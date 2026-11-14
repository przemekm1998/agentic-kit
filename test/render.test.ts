import { describe, expect, it } from "vitest";
import { render, squeezeBlankLines } from "../src/render.ts";

const ctx = (modules: string[], data: Record<string, unknown> = {}) => ({ modules: new Set(modules), data });

describe("render", () => {
  it("drops standalone conditional lines and keeps inline ones", () => {
    const tpl = "a\n{{#if x}}\nb{{#if y}} and y{{/if}}\n{{/if}}\nc\n";
    expect(render(tpl, ctx(["x", "y"]))).toBe("a\nb and y\nc\n");
    expect(render(tpl, ctx(["x"]))).toBe("a\nb\nc\n");
    expect(render(tpl, ctx([]))).toBe("a\nc\n");
  });

  it("supports not, values, json and join", () => {
    const data = { values: { name: "kit", list: ["a", "b"], on: true } };
    expect(render("{{#if not x}}no x{{/if}}", ctx([]))).toBe("no x");
    expect(render("{{#if values.on}}on{{/if}}", ctx([], data))).toBe("on");
    expect(render("{{values.name}} {{json values.list}} {{join values.list \", \"}}", ctx([], data))).toBe(
      'kit ["a","b"] a, b'
    );
  });

  it("throws on unknown values and unbalanced blocks", () => {
    expect(() => render("{{values.missing}}", ctx([], { values: {} }))).toThrow(/not found/);
    expect(() => render("{{#if x}}", ctx([]))).toThrow(/Unclosed/);
    expect(() => render("{{/if}}", ctx([]))).toThrow(/Unmatched/);
  });

  it("squeezes blank lines", () => {
    expect(squeezeBlankLines("\na\n\n\n\nb\n\n")).toBe("a\n\nb\n");
  });
});
