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

  it("keeps coding guidance out of CLAUDE.md", () => {
    const block = unitContent(["jscpd", "sonar", "webstorm-mcp"], ".claude/CLAUDE.md");
    expect(block).toContain("`implement-task`");
    expect(block).not.toContain("pnpm sonar");
  });
});

describe("explorer agent", () => {
  it("lists WebStorm search tools only with webstorm-mcp", () => {
    expect(unitContent([], ".claude/agents/explorer.md")).toMatch(/^tools: Read, Grep, Glob$/m);
    expect(unitContent(["webstorm-mcp"], ".claude/agents/explorer.md")).toMatch(/^tools: Read, Grep, Glob, mcp__webstorm__search_text/m);
  });
});

describe("implement-task skill", () => {
  const skill = (modules: string[]) => unitContent(modules, ".claude/skills/implement-task/SKILL.md");

  it("adds module sections only when the module is on", () => {
    expect(skill([])).not.toMatch(/SonarQube|dry-refactoring|WebStorm MCP/);
    expect(skill(["jscpd"])).toContain("dry-refactoring");
    expect(skill(["webstorm-mcp"])).toContain("get_file_problems");
    expect(skill(["sonar"])).toContain("`pnpm sonar`");
    expect(skill(["lint-format"])).toContain("pnpm lint:fix");
    expect(skill([])).not.toContain("lint:fix");
  });

  it("runs SonarQube after DRY", () => {
    expect(skill(["jscpd", "sonar"])).toContain("final and deduplicated");
  });
});
