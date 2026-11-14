import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { FIXTURES, fakeRunner, kit, read, readJson, tempRepo } from "./helpers.ts";
import type { Lock } from "../src/lock.ts";
import type { ConflictInfo } from "../src/reconcile.ts";

/** A copy of the source repo's .claude/, .agents/, openspec/ and tooling config. */
/** The fixture's own copy of a file, to compare what adopt did to the repo's version. */
const original = (file: string) => fs.readFileSync(path.join(FIXTURES, "source-repo", file), "utf8");

function sourceRepo(): string {
  const dir = tempRepo();
  fs.cpSync(path.join(FIXTURES, "source-repo"), dir, { recursive: true, verbatimSymlinks: true });
  fs.renameSync(path.join(dir, "gitignore.fixture"), path.join(dir, ".gitignore"));
  return dir;
}

describe("adopt on the source repo", () => {
  it("records matching files, asks about differing ones, and leaves a clean upgrade", async () => {
    const dir = sourceRepo();
    const asked: ConflictInfo[] = [];
    const runner = fakeRunner();
    const { code, log } = await kit(dir, ["adopt"], {
      runner,
      resolver: async (c) => {
        asked.push(c);
        return c.canLocal ? "local" : c.key === "oxlint.config.ts" ? "keep" : "take";
      },
    });
    expect(code, log.text()).toBe(0);

    // Modules and values are detected from the files already there.
    const config = readJson<{ modules: string[]; values: Record<string, unknown> }>(dir, "agentic.config.json");
    expect(config.modules).toEqual(["lint-format", "jscpd", "sonar", "webstorm-mcp"]);
    expect(config.values).toMatchObject({ sourceDir: "app", sonar: { projectKey: "cohort-004-project" } });

    const lock = readJson<Lock>(dir, ".agentic.lock");
    // Identical to the library: recorded without asking.
    const askedKeys = asked.map((c) => c.key);
    for (const file of [
      ".claude/agents/explorer.md",
      ".claude/skills/playwright-cli/references/tracing.md",
      "sonar-project.properties",
    ]) {
      expect(askedKeys, file).not.toContain(file);
      expect(lock.files, file).toHaveProperty([file]);
    }
    // The glossary migration ran first, so the glossary paths in config.yaml already match.
    expect(fs.existsSync(path.join(dir, "GLOSSARY.md"))).toBe(false);
    expect(read(dir, "openspec/GLOSSARY.md")).toBe(original("GLOSSARY.md"));
    expect(read(dir, "openspec/config.yaml")).not.toMatch(/(?<!openspec\/)GLOSSARY\.md/);
    expect(askedKeys).not.toContain("openspec/config.yaml#/operations");
    // The source's proposal rule is unquoted and contains ": ", so YAML reads it as a map. The library
    // quotes it, adopt asks, and taking the library version turns it back into a string.
    const rules = asked.find((c) => c.key === "openspec/config.yaml#/rules");
    expect(JSON.stringify(rules?.current)).toMatch(/\{/);
    const adoptedRules = (parse(read(dir, "openspec/config.yaml")) as { rules: { proposal: unknown[] } }).rules.proposal;
    expect(adoptedRules.every((r) => typeof r === "string")).toBe(true);

    // Differing files were offered one by one.
    expect(askedKeys).toEqual(
      expect.arrayContaining([
        ".claude/CLAUDE.md",
        ".claude/skills/coding-standards/SKILL.md",
        ".claude/skills/show-me/SKILL.md",
        ".jscpd.json",
        "oxlint.config.ts",
      ])
    );
    // "local": the repo's coding standards moved to local.md, the shell took their place.
    expect(read(dir, ".claude/skills/coding-standards/local.md")).toBe(original(".claude/skills/coding-standards/SKILL.md"));
    expect(read(dir, ".claude/skills/coding-standards/SKILL.md")).not.toBe(original(".claude/skills/coding-standards/SKILL.md"));
    expect(lock.files).toHaveProperty([".claude/skills/coding-standards/SKILL.md"]);
    // "keep": left as is and marked unmanaged.
    expect(read(dir, "oxlint.config.ts")).toBe(original("oxlint.config.ts"));
    expect(config).toMatchObject({ unmanaged: ["oxlint.config.ts"] });
    // "take" on CLAUDE.md: the block goes on top and the old text stays below it.
    const claudeMd = read(dir, ".claude/CLAUDE.md");
    expect(claudeMd.indexOf("<!-- agentic-kit:end -->")).toBeLessThan(claudeMd.indexOf(original(".claude/CLAUDE.md").trim()));

    // Unrelated settings survive; the skills CLI symlinks are reported.
    expect(readJson<{ permissions: { allow: string[] } }>(dir, ".claude/settings.json").permissions.allow).toContain(
      "mcp__sonarqube__show_rule"
    );
    expect(log.text()).toMatch(/\.claude\/skills\/show-me is a symlink to \.\.\/\.\.\/\.agents\/skills\/show-me/);
    expect(runner.calls.map((c) => c.args.join(" "))).toContain("update .");

    const again = await kit(dir, ["upgrade", "--no-external"]);
    expect(again.log.text()).not.toMatch(/edited locally|conflict|added|updated/);
  });

  it("without a resolver, reports differing files and changes none of them", async () => {
    const dir = sourceRepo();
    const before = read(dir, ".claude/skills/show-me/SKILL.md");
    const { log } = await kit(dir, ["adopt", "--no-external"]);
    expect(log.text()).toMatch(/show-me\/SKILL\.md \(exists with different content/);
    expect(read(dir, ".claude/skills/show-me/SKILL.md")).toBe(before);
    expect(readJson<Lock>(dir, ".agentic.lock").files).not.toHaveProperty([".claude/skills/show-me/SKILL.md"]);
  });

  it("refuses to adopt a repo that is already managed", async () => {
    const dir = tempRepo();
    await kit(dir, ["init", "--no-external"]);
    expect((await kit(dir, ["adopt"])).code).toBe(1);
  });
});
