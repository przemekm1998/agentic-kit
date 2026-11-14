import fs from "node:fs";
import path from "node:path";
import YAML from "yaml";
import { KitError } from "./paths.ts";

/** A JSON or YAML file edited key by key, so keys the CLI does not manage survive untouched. */
export interface StructuredDoc {
  get(pointer: readonly string[]): unknown;
  set(pointer: readonly string[], value: unknown): void;
  /** Deletes the key and prunes parents it leaves empty. */
  delete(pointer: readonly string[]): void;
  isEmpty(): boolean;
  serialize(): string;
}

/** Reads and writes repo files relative to `root`. Structured docs are cached until `flush()`. */
export class Workspace {
  readonly root: string;
  private readonly docs = new Map<string, { doc: StructuredDoc; dirty: boolean }>();

  constructor(root: string) {
    this.root = root;
  }

  abs(rel: string): string {
    return path.join(this.root, rel);
  }

  exists(rel: string): boolean {
    return fs.existsSync(this.abs(rel));
  }

  read(rel: string): string | undefined {
    try {
      return fs.readFileSync(this.abs(rel), "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
      throw error;
    }
  }

  write(rel: string, content: string): void {
    const file = this.abs(rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
  }

  /** Deletes a file and any parent folders it leaves empty, up to the root. */
  remove(rel: string): void {
    fs.rmSync(this.abs(rel), { force: true });
    let dir = path.dirname(this.abs(rel));
    while (dir.startsWith(this.root + path.sep) && fs.existsSync(dir) && fs.readdirSync(dir).length === 0) {
      fs.rmdirSync(dir);
      dir = path.dirname(dir);
    }
  }

  rename(from: string, to: string): void {
    fs.mkdirSync(path.dirname(this.abs(to)), { recursive: true });
    fs.renameSync(this.abs(from), this.abs(to));
  }

  doc(rel: string): StructuredDoc {
    let entry = this.docs.get(rel);
    if (!entry) {
      const text = this.read(rel);
      const doc = /\.ya?ml$/.test(rel) ? new YamlDoc(rel, text) : new JsonDoc(rel, text);
      entry = { doc, dirty: false };
      this.docs.set(rel, entry);
    }
    return entry.doc;
  }

  markDirty(rel: string): void {
    const entry = this.docs.get(rel);
    if (entry) entry.dirty = true;
  }

  /** Writes changed structured docs. A doc left with no keys is deleted. */
  flush(): void {
    for (const [rel, entry] of this.docs) {
      if (!entry.dirty) continue;
      if (entry.doc.isEmpty()) this.remove(rel);
      else this.write(rel, entry.doc.serialize());
      entry.dirty = false;
    }
    this.docs.clear();
  }
}

class JsonDoc implements StructuredDoc {
  private data: Record<string, unknown>;
  private readonly indent: string;

  constructor(rel: string, text: string | undefined) {
    try {
      this.data = text?.trim() ? (JSON.parse(text) as Record<string, unknown>) : {};
    } catch (error) {
      throw new KitError(`${rel} is not valid JSON: ${(error as Error).message}`);
    }
    this.indent = text?.match(/^([ \t]+)"/m)?.[1] ?? "  ";
  }

  get(pointer: readonly string[]): unknown {
    let node: unknown = this.data;
    for (const seg of pointer) {
      if (!node || typeof node !== "object") return undefined;
      node = (node as Record<string, unknown>)[seg];
    }
    return node;
  }

  set(pointer: readonly string[], value: unknown): void {
    let node = this.data;
    for (const seg of pointer.slice(0, -1)) {
      const next = node[seg];
      if (!next || typeof next !== "object") node[seg] = {};
      node = node[seg] as Record<string, unknown>;
    }
    const key = pointer.at(-1)!;
    if (key in node || !isSortedDependencyMap(pointer, node)) {
      node[key] = value;
      return;
    }
    // Keep dependency maps sorted the way package managers write them.
    const entries = Object.entries(node);
    const at = entries.findIndex(([k]) => k > key);
    entries.splice(at === -1 ? entries.length : at, 0, [key, value]);
    for (const k of Object.keys(node)) delete node[k];
    Object.assign(node, Object.fromEntries(entries));
  }

  delete(pointer: readonly string[]): void {
    const parents: Array<Record<string, unknown>> = [this.data];
    for (const seg of pointer.slice(0, -1)) {
      const next = parents.at(-1)![seg];
      if (!next || typeof next !== "object") return;
      parents.push(next as Record<string, unknown>);
    }
    delete parents.at(-1)![pointer.at(-1)!];
    for (let i = parents.length - 1; i > 0; i--) {
      const child = parents[i]!;
      const empty = Array.isArray(child) ? child.length === 0 : Object.keys(child).length === 0;
      if (!empty) break;
      delete parents[i - 1]![pointer[i - 1]!];
    }
  }

  isEmpty(): boolean {
    return Object.keys(this.data).length === 0;
  }

  serialize(): string {
    return JSON.stringify(this.data, null, this.indent) + "\n";
  }
}

function isSortedDependencyMap(pointer: readonly string[], node: Record<string, unknown>): boolean {
  if (pointer.length !== 2 || !/^(dev|peer|optional)?[dD]ependencies$/.test(pointer[0]!)) return false;
  const keys = Object.keys(node);
  return keys.every((k, i) => i === 0 || keys[i - 1]! <= k);
}

class YamlDoc implements StructuredDoc {
  private readonly doc: YAML.Document;

  constructor(rel: string, text: string | undefined) {
    this.doc = YAML.parseDocument(text ?? "");
    if (this.doc.errors.length > 0) throw new KitError(`${rel} is not valid YAML: ${this.doc.errors[0]!.message}`);
    if (this.doc.contents === null) this.doc.contents = this.doc.createNode({}) as YAML.Document["contents"];
  }

  get(pointer: readonly string[]): unknown {
    const node = this.doc.getIn(pointer, true);
    return node === undefined ? undefined : YAML.isNode(node) ? node.toJSON() : node;
  }

  set(pointer: readonly string[], value: unknown): void {
    const node = this.doc.createNode(value);
    if (YAML.isCollection(node)) setBlockStrings(node);
    this.doc.setIn(pointer, node);
  }

  delete(pointer: readonly string[]): void {
    this.doc.deleteIn(pointer);
    for (let i = pointer.length - 1; i > 0; i--) {
      const parent = this.doc.getIn(pointer.slice(0, i), true);
      if (!YAML.isCollection(parent) || parent.items.length > 0) break;
      this.doc.deleteIn(pointer.slice(0, i));
    }
  }

  isEmpty(): boolean {
    const contents = this.doc.contents;
    return !YAML.isCollection(contents) || contents.items.length === 0;
  }

  serialize(): string {
    return this.doc.toString({ lineWidth: 0 });
  }
}

/** Multi-line strings render as `|` blocks, which read better than escaped scalars. */
function setBlockStrings(node: YAML.Node): void {
  YAML.visit(node, {
    Scalar(_key, scalar) {
      if (typeof scalar.value === "string" && scalar.value.includes("\n")) scalar.type = "BLOCK_LITERAL";
    },
  });
}
