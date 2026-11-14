import { hashValue, sha256 } from "./hash.ts";
import type { Ref } from "./lock.ts";
import type { Workspace } from "./workspace.ts";

/** One thing the library manages in a consumer repo, with the content it should have. */
export type Unit =
  | { kind: "file"; path: string; content: string }
  | { kind: "block"; path: string; content: string }
  | { kind: "entry"; path: string; pointer: string[]; itemId?: string; value: unknown };

/** Created once when missing and never touched again. Not recorded in the lock. */
export type Seed =
  | { kind: "file"; path: string; content: string }
  | { kind: "entry"; path: string; pointer: string[]; value: unknown }
  | { kind: "line"; path: string; line: string };

export const BLOCK_START = "<!-- agentic-kit:start -->";
export const BLOCK_END = "<!-- agentic-kit:end -->";
export const REPO_SECTION = "<!-- Repo-specific instructions go below this line. -->";

export function refOf(unit: Unit): Ref {
  if (unit.kind === "entry") {
    return unit.itemId === undefined
      ? { kind: "entry", path: unit.path, pointer: unit.pointer }
      : { kind: "entry", path: unit.path, pointer: unit.pointer, itemId: unit.itemId };
  }
  return { kind: unit.kind, path: unit.path };
}

export function unitHash(unit: Unit): string {
  return unit.kind === "entry" ? hashValue(unit.value) : sha256(unit.content);
}

export function unitText(unit: Unit): string {
  return unit.kind === "entry" ? JSON.stringify(unit.value, null, 2) + "\n" : unit.content;
}

export interface Current {
  /** Hash of what is on disk, or undefined when the unit is absent. */
  hash?: string;
  /** What is on disk, for diffs. For a block without markers, the whole file. */
  text?: string;
}

/**
 * Reads a unit's current state. Array items have no identity of their own, so `candidates`
 * (the locked and the desired hash) say which element counts as "this item".
 */
export function readRef(ws: Workspace, ref: Ref, candidates: readonly string[]): Current {
  if (ref.kind === "file") {
    const text = ws.read(ref.path);
    return text === undefined ? {} : { hash: sha256(text), text };
  }
  if (ref.kind === "block") {
    const text = ws.read(ref.path);
    if (text === undefined) return {};
    const body = extractBlock(text);
    return body === undefined ? { text } : { hash: sha256(body), text: body };
  }
  const value = ws.doc(ref.path).get(ref.pointer);
  if (ref.itemId === undefined) {
    return value === undefined ? {} : { hash: hashValue(value), text: JSON.stringify(value, null, 2) + "\n" };
  }
  if (!Array.isArray(value)) return {};
  const match = value.find((item) => candidates.includes(hashValue(item)));
  return match === undefined ? {} : { hash: hashValue(match), text: JSON.stringify(match, null, 2) + "\n" };
}

/** Writes a unit. `replaceHash` is the hash of the array item to replace in place, if any. */
export function applyUnit(ws: Workspace, unit: Unit, replaceHash?: string): void {
  if (unit.kind === "file") return ws.write(unit.path, unit.content);
  if (unit.kind === "block") return ws.write(unit.path, writeBlock(ws.read(unit.path), unit.content));
  const doc = ws.doc(unit.path);
  ws.markDirty(unit.path);
  if (unit.itemId === undefined) return doc.set(unit.pointer, unit.value);
  const current = doc.get(unit.pointer);
  const list = Array.isArray(current) ? [...current] : [];
  const at = replaceHash === undefined ? -1 : list.findIndex((item) => hashValue(item) === replaceHash);
  if (at === -1) list.push(unit.value);
  else list[at] = unit.value;
  doc.set(unit.pointer, list);
}

/** Removes a managed unit whose content still hashes to `hash`. */
export function removeRef(ws: Workspace, ref: Ref, hash: string): void {
  if (ref.kind === "file") return ws.remove(ref.path);
  if (ref.kind === "block") {
    const rest = dropBlock(ws.read(ref.path) ?? "");
    if (rest.trim() === "" || rest.trim() === REPO_SECTION) ws.remove(ref.path);
    else ws.write(ref.path, rest);
    return;
  }
  const doc = ws.doc(ref.path);
  ws.markDirty(ref.path);
  if (ref.itemId === undefined) return doc.delete(ref.pointer);
  const list = doc.get(ref.pointer);
  if (!Array.isArray(list)) return;
  const kept = list.filter((item) => hashValue(item) !== hash);
  if (kept.length === 0) doc.delete(ref.pointer);
  else doc.set(ref.pointer, kept);
}

export function applySeed(ws: Workspace, seed: Seed): boolean {
  if (seed.kind === "file") {
    if (ws.exists(seed.path)) return false;
    ws.write(seed.path, seed.content);
    return true;
  }
  if (seed.kind === "line") {
    const text = ws.read(seed.path) ?? "";
    if (text.split(/\r?\n/).some((l) => l.trim() === seed.line)) return false;
    ws.write(seed.path, text + (text === "" || text.endsWith("\n") ? "" : "\n") + seed.line + "\n");
    return true;
  }
  const doc = ws.doc(seed.path);
  if (doc.get(seed.pointer) !== undefined) return false;
  doc.set(seed.pointer, seed.value);
  ws.markDirty(seed.path);
  return true;
}

export function extractBlock(text: string): string | undefined {
  const start = text.indexOf(BLOCK_START);
  const end = text.indexOf(BLOCK_END);
  if (start === -1 || end === -1 || end < start) return undefined;
  return text.slice(start + BLOCK_START.length, end).replace(/^\r?\n/, "");
}

function writeBlock(existing: string | undefined, body: string): string {
  const block = `${BLOCK_START}\n${body}${BLOCK_END}`;
  if (existing === undefined) return `${block}\n\n${REPO_SECTION}\n`;
  const start = existing.indexOf(BLOCK_START);
  const end = existing.indexOf(BLOCK_END);
  if (start !== -1 && end > start) return existing.slice(0, start) + block + existing.slice(end + BLOCK_END.length);
  // No markers yet: the library block goes on top and everything already there becomes repo-owned.
  return `${block}\n\n${REPO_SECTION}\n\n${existing}`;
}

function dropBlock(text: string): string {
  const start = text.indexOf(BLOCK_START);
  const end = text.indexOf(BLOCK_END);
  if (start === -1 || end < start) return text;
  return (text.slice(0, start) + text.slice(end + BLOCK_END.length)).replace(/^\s+/, "");
}
