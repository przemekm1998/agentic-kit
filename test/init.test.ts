import { createHash } from "node:crypto";
import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { fakeRunner, kit, read, readJson, snapshotTree, tempRepo, write } from "./helpers.ts";
import type { Lock } from "../src/lock.ts";

const sha = (s: string) => "sha256:" + createHash("sha256").update(s).digest("hex");

describe("init", () => {
  it("writes the core tree, config and lock with hashes that match disk", async () => {
    const dir = tempRepo();
    const runner = fakeRunner();
    const { code } = await kit(dir, ["init"], { runner });
    expect(code).toBe(0);

    expect(Object.keys(snapshotTree(dir)).sort()).toEqual([
      ".agentic.lock",
      ".claude/CLAUDE.md",
      ".claude/agents/explorer.md",
      ".claude/settings.json",
      ".claude/skills/coding-standards/SKILL.md",
      ".claude/skills/playwright-cli/SKILL.md",
      ".claude/skills/playwright-cli/references/element-attributes.md",
      ".claude/skills/playwright-cli/references/playwright-tests.md",
      ".claude/skills/playwright-cli/references/pr-attachments.md",
      ".claude/skills/playwright-cli/references/request-mocking.md",
      ".claude/skills/playwright-cli/references/running-code.md",
      ".claude/skills/playwright-cli/references/session-management.md",
      ".claude/skills/playwright-cli/references/storage-state.md",
      ".claude/skills/playwright-cli/references/test-generation.md",
      ".claude/skills/playwright-cli/references/tracing.md",
      ".claude/skills/playwright-cli/references/video-recording.md",
      ".claude/skills/show-me/SKILL.md",
      ".gitignore",
      "agentic.config.json",
      "openspec/GLOSSARY.md",
      "openspec/config.yaml",
    ]);

    const lock = readJson<Lock>(dir, ".agentic.lock");
    expect(lock.version).toBe("0.1.0");
    for (const [file, hash] of Object.entries(lock.files)) expect(hash, file).toBe(sha(read(dir, file)));
    expect(lock.jsonKeys[".claude/settings.json"]).toHaveProperty(["/enabledPlugins/mattpocock-skills@claude-plugins-official"]);
    expect(lock.files).not.toHaveProperty(["openspec/GLOSSARY.md"]);
    expect(lock.external.unslop).toContain("cursor/plugins/tree/");

    expect(readJson(dir, "agentic.config.json")).toMatchObject({ version: "0.1.0", modules: [] });
    expect(readJson(dir, ".claude/settings.json")).toEqual({
      enabledPlugins: { "mattpocock-skills@claude-plugins-official": true },
    });
    expect(read(dir, ".gitignore")).toContain(".claude/settings.local.json");

    const commands = runner.calls.map((c) => [c.command, ...c.args].join(" "));
    expect(commands).toContain("openspec init --tools claude --no-animation .");
    expect(commands.some((c) => c.startsWith("npx -y skills add https://github.com/cursor/plugins/tree/"))).toBe(true);
  });

  it("installs the jscpd skills by reference, pinned to a commit", async () => {
    const dir = tempRepo();
    const runner = fakeRunner();
    await kit(dir, ["init", "-m", "jscpd"], { runner });
    const add = runner.calls.find((c) => c.args.includes("kucherenko/jscpd@b79927a32fbfa38f9580c224d679c8ef855c1d5f"));
    expect(add?.args).toEqual([
      "-y", "skills", "add", "kucherenko/jscpd@b79927a32fbfa38f9580c224d679c8ef855c1d5f",
      "--skill", "dry-refactoring", "--skill", "jscpd", "-a", "claude-code", "-y",
    ]);
  });

  it("refuses to run twice or over files it would manage", async () => {
    const dir = tempRepo();
    await kit(dir, ["init", "--no-external"]);
    expect((await kit(dir, ["init"])).code).toBe(1);

    const other = tempRepo();
    write(other, ".claude/skills/show-me/SKILL.md", "mine\n");
    const res = await kit(other, ["init", "--no-external"]);
    expect(res.code).toBe(1);
    expect(res.log.text()).toMatch(/adopt/);
    expect(fs.existsSync(`${other}/agentic.config.json`)).toBe(false);
  });

  it("rejects unknown modules", async () => {
    const res = await kit(tempRepo(), ["init", "-m", "nope"]);
    expect(res.code).toBe(1);
    expect(res.log.text()).toMatch(/Unknown module/);
  });
});
