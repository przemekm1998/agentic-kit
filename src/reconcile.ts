import { lockDelete, lockGet, lockRefs, lockSet, refKey, type Lock, type Ref } from "./lock.ts";
import { applyUnit, readRef, refOf, removeRef, unitHash, unitText, type Unit } from "./units.ts";
import type { Workspace } from "./workspace.ts";

export type Status =
  | "added" // written, was absent
  | "updated" // untouched since last write, replaced with the new version
  | "unchanged"
  | "adopted" // already identical to the library version, now recorded
  | "removed" // no longer wanted and untouched, deleted
  | "edited" // changed by the repo, left alone
  | "deleted" // managed but missing on disk, left missing
  | "conflict" // exists unmanaged with different content, left alone
  | "released" // no longer managed, left in place because the repo changed it or took it over
  | "forced" // repo edit overwritten because of --force
  | "took" // adopt: library version taken
  | "kept" // adopt: repo version kept and marked unmanaged
  | "localized"; // adopt: repo version moved to local.md, library version taken

export interface Result {
  key: string;
  status: Status;
  detail?: string;
}

export type Choice = "take" | "keep" | "local";

export interface ConflictInfo {
  key: string;
  current: string;
  desired: string;
  /** A skill's SKILL.md, where the repo's version can move to local.md. */
  canLocal: boolean;
}

export type Resolver = (conflict: ConflictInfo) => Promise<Choice>;

export interface ReconcileOptions {
  unmanaged: readonly string[];
  force?: boolean;
  dryRun?: boolean;
  resolver?: Resolver;
}

export interface ReconcileOutcome {
  results: Result[];
  /** Keys the resolver chose to keep, to be added to `unmanaged` in the config. */
  kept: string[];
}

/**
 * Brings managed units in line with `desired`, using the lock to tell library-written content from
 * repo edits. Never overwrites a repo edit unless forced. Mutates `lock`.
 */
export async function reconcile(
  ws: Workspace,
  desired: readonly Unit[],
  lock: Lock,
  options: ReconcileOptions
): Promise<ReconcileOutcome> {
  const results: Result[] = [];
  const kept: string[] = [];
  const isUnmanaged = (key: string) => options.unmanaged.some((u) => covers(u, key));
  const write = (unit: Unit, replaceHash?: string) => {
    if (!options.dryRun) applyUnit(ws, unit, replaceHash);
  };
  const wanted = new Set<string>();

  for (const unit of desired) {
    const ref = refOf(unit);
    const key = refKey(ref);
    if (isUnmanaged(key)) continue;
    wanted.add(key);
    const locked = lockGet(lock, ref);
    const want = unitHash(unit);
    const current = readRef(ws, ref, [locked, want].filter((h): h is string => h !== undefined));
    const record = (status: Status, detail?: string) => {
      lockSet(lock, ref, want);
      results.push({ key, status, ...(detail ? { detail } : {}) });
    };

    if (current.hash === want) {
      record(locked === undefined ? "adopted" : "unchanged");
    } else if (locked !== undefined && current.hash === locked) {
      write(unit, locked);
      record("updated");
    } else if (locked !== undefined && !options.force) {
      results.push({ key, status: current.hash === undefined ? "deleted" : "edited" });
    } else if (locked !== undefined) {
      write(unit, locked);
      record("forced");
    } else if (current.text === undefined) {
      write(unit);
      record("added");
    } else if (options.force) {
      write(unit);
      record("forced");
    } else if (options.resolver && !options.dryRun) {
      const canLocal = unit.kind === "file" && /^\.claude\/skills\/[^/]+\/SKILL\.md$/.test(unit.path);
      const choice = await options.resolver({ key, current: current.text, desired: unitText(unit), canLocal });
      if (choice === "keep") {
        kept.push(key);
        results.push({ key, status: "kept" });
      } else if (choice === "local" && canLocal) {
        const localPath = unit.path.replace(/SKILL\.md$/, "local.md");
        const existing = ws.read(localPath);
        ws.write(localPath, existing === undefined ? current.text : `${existing}\n${current.text}`);
        write(unit);
        record("localized", localPath);
      } else {
        write(unit);
        record("took", unit.kind === "block" && current.hash === undefined ? "existing content kept below the block" : undefined);
      }
    } else if (unit.kind === "block" && current.hash === undefined) {
      // A repo-owned file without markers yet: the block goes on top and nothing is lost.
      write(unit);
      record("added", "existing content kept below the block");
    } else {
      results.push({ key, status: "conflict" });
    }
  }

  for (const { ref, hash } of lockRefs(lock)) {
    const key = refKey(ref);
    if (wanted.has(key)) continue;
    lockDelete(lock, ref);
    if (isUnmanaged(key)) {
      results.push({ key, status: "released", detail: "marked unmanaged" });
      continue;
    }
    const current = readRef(ws, ref, [hash]);
    if (current.hash === hash) {
      if (!options.dryRun) removeRef(ws, ref, hash);
      results.push({ key, status: "removed" });
    } else if (current.hash === undefined && !isPresent(ref, current.text)) {
      results.push({ key, status: "removed", detail: "already gone" });
    } else {
      results.push({ key, status: "released", detail: "edited locally, left in place" });
    }
  }
  return { results, kept };
}

/** `unmanaged` entries match a path, anything inside a folder path, or an entry of a file. */
export function covers(pattern: string, key: string): boolean {
  const p = pattern.replace(/\/+$/, "");
  return key === p || key.startsWith(p + "/") || key.startsWith(p + "#");
}

function isPresent(ref: Ref, text: string | undefined): boolean {
  // A block whose markers are gone, or an array item that changed, cannot be told apart from removal.
  return ref.kind === "file" && text !== undefined;
}
