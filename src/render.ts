import { KitError } from "./paths.ts";

export interface RenderContext {
  /** Enabled module names, tested by `{{#if <module>}}`. */
  modules: ReadonlySet<string>;
  /** Lookup root for `{{values.x}}` and `{{derived.x}}`. */
  data: Record<string, unknown>;
}

// A conditional tag alone on its line takes the whole line with it, so blocks leave no stray blank lines.
const STANDALONE_TAG = /^[ \t]*(\{\{[#/]if\b[^}]*\}\})[ \t]*\r?\n/gm;
const TOKEN = /\{\{\s*([^}]+?)\s*\}\}/g;

/**
 * Minimal template language:
 * - `{{#if module}}...{{/if}}` (nestable; `{{#if not module}}` negates; a dotted path tests a value)
 * - `{{path}}`, `{{json path}}`, `{{join path ", "}}`
 * Unknown paths throw, so template typos fail loudly.
 */
export function render(template: string, ctx: RenderContext): string {
  const src = template.replace(STANDALONE_TAG, "$1");
  const stack: boolean[] = [];
  const active = () => stack.every(Boolean);
  let out = "";
  let last = 0;
  for (const match of src.matchAll(TOKEN)) {
    if (active()) out += src.slice(last, match.index);
    last = match.index + match[0].length;
    const expr = match[1]!;
    if (expr.startsWith("#if ")) {
      stack.push(evalCondition(expr.slice(4).trim(), ctx));
    } else if (expr === "/if") {
      if (stack.length === 0) throw new KitError(`Unmatched {{/if}} in template`);
      stack.pop();
    } else if (active()) {
      out += evalExpression(expr, ctx);
    }
  }
  if (stack.length > 0) throw new KitError(`Unclosed {{#if}} in template`);
  return out + src.slice(last);
}

/** Collapse runs of blank lines and end with exactly one newline. For Markdown output. */
export function squeezeBlankLines(text: string): string {
  return text.replace(/\n{3,}/g, "\n\n").trim() + "\n";
}

function evalCondition(cond: string, ctx: RenderContext): boolean {
  if (cond.startsWith("not ")) return !evalCondition(cond.slice(4).trim(), ctx);
  if (cond.includes(".")) return Boolean(lookup(cond, ctx, false));
  return ctx.modules.has(cond);
}

function evalExpression(expr: string, ctx: RenderContext): string {
  const [head, ...rest] = splitArgs(expr);
  if (head === "json") return JSON.stringify(lookup(rest[0]!, ctx));
  if (head === "join") {
    const value = lookup(rest[0]!, ctx);
    if (!Array.isArray(value)) throw new KitError(`{{join}} needs an array: ${rest[0]}`);
    return value.join(rest[1] ?? ",");
  }
  return String(lookup(head!, ctx));
}

function lookup(dotted: string, ctx: RenderContext, strict = true): unknown {
  let value: unknown = ctx.data;
  for (const part of dotted.split(".")) {
    value = value && typeof value === "object" ? (value as Record<string, unknown>)[part] : undefined;
  }
  if (value === undefined && strict) throw new KitError(`Template value not found: ${dotted}`);
  return value;
}

function splitArgs(expr: string): string[] {
  return [...expr.matchAll(/"([^"]*)"|(\S+)/g)].map((m) => m[1] ?? m[2]!);
}
