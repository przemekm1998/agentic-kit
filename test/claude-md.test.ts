import { describe, expect, it } from "vitest";
import { resolveConfig } from "../src/config.ts";
import { buildDesired, MODULE_NAMES } from "../src/modules.ts";

function combinations<T>(items: readonly T[]): T[][] {
  return items.reduce<T[][]>((acc, item) => [...acc, ...acc.map((c) => [...c, item])], [[]]);
}

function unitContent(modules: string[], path: string): string {
  const config = resolveConfig({ version: "0.1.0", modules, values: { sonar: { projectKey: "demo" } } as never });
  const unit = buildDesired(config).units.find((u) => u.path === path && u.kind !== "entry");
  if (!unit || unit.kind === "entry") throw new Error(`no unit for ${path}`);
  return unit.content;
}

describe("CLAUDE.md block", () => {
  for (const modules of combinations(MODULE_NAMES)) {
    it(`renders for [${modules.join(", ") || "core"}]`, () => {
      expect(unitContent(modules, ".claude/CLAUDE.md")).toMatchSnapshot();
    });
  }

  it("mentions pnpm sonar in the DRY section only when sonar is on", () => {
    expect(unitContent(["jscpd"], ".claude/CLAUDE.md")).toContain("task is written.\n");
    expect(unitContent(["jscpd", "sonar"], ".claude/CLAUDE.md")).toContain("task is written, before running pnpm sonar.");
  });
});

describe("explorer agent", () => {
  it("lists WebStorm search tools only with webstorm-mcp", () => {
    expect(unitContent([], ".claude/agents/explorer.md")).toMatch(/^tools: Read, Grep, Glob$/m);
    expect(unitContent(["webstorm-mcp"], ".claude/agents/explorer.md")).toMatch(/^tools: Read, Grep, Glob, mcp__webstorm__search_text/m);
  });
});
