import { LOCK_FILE, KitError } from "./paths.ts";
import type { Workspace } from "./workspace.ts";

/** Address of one managed unit, independent of its content. */
export type Ref =
  | { kind: "file"; path: string }
  | { kind: "block"; path: string }
  | { kind: "entry"; path: string; pointer: string[]; itemId?: string };

export interface Lock {
  version: string;
  /** Whole files: path → hash of content. */
  files: Record<string, string>;
  /** Marked blocks inside repo-owned files: path → hash of the block body. */
  blocks: Record<string, string>;
  /** Keys inside shared JSON/YAML files: path → entry id → hash of the value. */
  jsonKeys: Record<string, Record<string, string>>;
  /** Skills installed by reference: id → source passed to the skills CLI. */
  external: Record<string, string>;
}

export function emptyLock(version: string): Lock {
  return { version, files: {}, blocks: {}, jsonKeys: {}, external: {} };
}

export function loadLock(ws: Workspace): Lock | undefined {
  const text = ws.read(LOCK_FILE);
  if (text === undefined) return undefined;
  try {
    return { ...emptyLock("0.0.0"), ...(JSON.parse(text) as Partial<Lock>) };
  } catch (error) {
    throw new KitError(`${LOCK_FILE} is not valid JSON: ${(error as Error).message}`);
  }
}

export function saveLock(ws: Workspace, lock: Lock): void {
  const sorted: Lock = {
    version: lock.version,
    files: sortKeys(lock.files),
    blocks: sortKeys(lock.blocks),
    jsonKeys: sortKeys(Object.fromEntries(Object.entries(lock.jsonKeys).map(([f, keys]) => [f, sortKeys(keys)]))),
    external: sortKeys(lock.external),
  };
  ws.write(LOCK_FILE, JSON.stringify(sorted, null, 2) + "\n");
}

export function cloneLock(lock: Lock): Lock {
  return structuredClone(lock);
}

/** JSON Pointer (RFC 6901) plus `[]<itemId>` for one member of an array. */
export function entryId(pointer: readonly string[], itemId?: string): string {
  const ptr = pointer.map((s) => "/" + s.replaceAll("~", "~0").replaceAll("/", "~1")).join("");
  return itemId === undefined ? ptr : `${ptr}[]${itemId}`;
}

export function parseEntryId(id: string): { pointer: string[]; itemId?: string } {
  const at = id.indexOf("[]");
  const ptr = at === -1 ? id : id.slice(0, at);
  const pointer = ptr
    .split("/")
    .slice(1)
    .map((s) => s.replaceAll("~1", "/").replaceAll("~0", "~"));
  return at === -1 ? { pointer } : { pointer, itemId: id.slice(at + 2) };
}

/** Stable string key for a ref: `path` for files and blocks, `path#<entry id>` for entries. */
export function refKey(ref: Ref): string {
  return ref.kind === "entry" ? `${ref.path}#${entryId(ref.pointer, ref.itemId)}` : ref.path;
}

export function lockGet(lock: Lock, ref: Ref): string | undefined {
  if (ref.kind === "file") return lock.files[ref.path];
  if (ref.kind === "block") return lock.blocks[ref.path];
  return lock.jsonKeys[ref.path]?.[entryId(ref.pointer, ref.itemId)];
}

export function lockSet(lock: Lock, ref: Ref, hash: string): void {
  if (ref.kind === "file") lock.files[ref.path] = hash;
  else if (ref.kind === "block") lock.blocks[ref.path] = hash;
  else (lock.jsonKeys[ref.path] ??= {})[entryId(ref.pointer, ref.itemId)] = hash;
}

export function lockDelete(lock: Lock, ref: Ref): void {
  if (ref.kind === "file") delete lock.files[ref.path];
  else if (ref.kind === "block") delete lock.blocks[ref.path];
  else {
    const keys = lock.jsonKeys[ref.path];
    if (!keys) return;
    delete keys[entryId(ref.pointer, ref.itemId)];
    if (Object.keys(keys).length === 0) delete lock.jsonKeys[ref.path];
  }
}

export function lockRefs(lock: Lock): Array<{ ref: Ref; hash: string }> {
  const out: Array<{ ref: Ref; hash: string }> = [];
  for (const [path, hash] of Object.entries(lock.files)) out.push({ ref: { kind: "file", path }, hash });
  for (const [path, hash] of Object.entries(lock.blocks)) out.push({ ref: { kind: "block", path }, hash });
  for (const [path, keys] of Object.entries(lock.jsonKeys)) {
    for (const [id, hash] of Object.entries(keys)) out.push({ ref: { kind: "entry", path, ...parseEntryId(id) }, hash });
  }
  return out;
}

function sortKeys<T>(obj: Record<string, T>): Record<string, T> {
  return Object.fromEntries(Object.entries(obj).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}
