import { createHash } from "node:crypto";
import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { kit, read, readJson, tempRepo, write } from "./helpers.ts";
import type { Lock } from "../src/lock.ts";

const sha = (s: string) => "sha256:" + createHash("sha256").update(s).digest("hex");
const SKILL = ".claude/skills/show-me/SKILL.md";

async function initialized(modules: string[] = []): Promise<string> {
  const dir = tempRepo();
  await kit(dir, ["init", "--no-external", ...(modules.length ? ["-m", modules.join(",")] : [])]);
  return dir;
}

function editLock(dir: string, fn: (lock: Lock) => void): void {
  const lock = readJson<Lock>(dir, ".agentic.lock");
  fn(lock);
  write(dir, ".agentic.lock", JSON.stringify(lock, null, 2));
}

describe("upgrade", () => {
  it("flags a hand-edited managed file and leaves it unchanged", async () => {
    const dir = await initialized();
    write(dir, SKILL, "my own version\n");
    const { code, log } = await kit(dir, ["upgrade", "--no-external"]);
    expect(code).toBe(0);
    expect(read(dir, SKILL)).toBe("my own version\n");
    expect(log.text()).toMatch(new RegExp(`${SKILL.replaceAll(".", "\\.")} \\(edited locally`));
    expect(readJson<Lock>(dir, ".agentic.lock").files[SKILL]).not.toBe(sha("my own version\n"));
  });

  it("overwrites a file the repo never touched when the library version changed", async () => {
    const dir = await initialized();
    const library = read(dir, SKILL);
    write(dir, SKILL, "old library version\n");
    editLock(dir, (lock) => (lock.files[SKILL] = sha("old library version\n")));
    const { log } = await kit(dir, ["upgrade", "--no-external"]);
    expect(read(dir, SKILL)).toBe(library);
    expect(log.text()).toMatch(/show-me\/SKILL\.md \(updated/);
  });

  it("--force takes the library version over a local edit", async () => {
    const dir = await initialized();
    const library = read(dir, SKILL);
    write(dir, SKILL, "mine\n");
    await kit(dir, ["upgrade", "--no-external", "--force"]);
    expect(read(dir, SKILL)).toBe(library);
  });

  it("re-renders untouched files when config values change", async () => {
    const dir = await initialized(["sonar"]);
    const config = readJson<{ values: { sonar: { projectKey: string } } }>(dir, "agentic.config.json");
    config.values.sonar.projectKey = "renamed";
    write(dir, "agentic.config.json", JSON.stringify(config));
    await kit(dir, ["upgrade", "--no-external"]);
    expect(read(dir, "sonar-project.properties")).toContain("sonar.projectKey=renamed");
  });

  it("keeps the repo's text outside the CLAUDE.md markers", async () => {
    const dir = await initialized();
    const original = read(dir, ".claude/CLAUDE.md");
    write(dir, ".claude/CLAUDE.md", original + "\n## Ours\n\nKeep me.\n");
    await kit(dir, ["add", "sonar", "--no-external"]);
    const after = read(dir, ".claude/CLAUDE.md");
    expect(after).not.toBe(original);
    expect(after).toMatch(/<!-- agentic-kit:end -->[\s\S]*## Ours\n\nKeep me\.\n$/);
  });

  it("runs pending migrations: moves the glossary and rewrites config.yaml references", async () => {
    const dir = await initialized();
    fs.rmSync(`${dir}/openspec/GLOSSARY.md`);
    write(dir, "GLOSSARY.md", "# Terms\n");
    write(dir, "docs/notes.md", "See GLOSSARY.md for terms.\n");
    write(dir, "openspec/config.yaml", read(dir, "openspec/config.yaml").replaceAll("openspec/GLOSSARY.md", "GLOSSARY.md"));
    editLock(dir, (lock) => (lock.version = "0.0.0"));

    const { log } = await kit(dir, ["upgrade", "--no-external"]);
    expect(fs.existsSync(`${dir}/GLOSSARY.md`)).toBe(false);
    expect(read(dir, "openspec/GLOSSARY.md")).toBe("# Terms\n");
    const yaml = read(dir, "openspec/config.yaml");
    expect(yaml).not.toMatch(/(?<!openspec\/)GLOSSARY\.md/);
    // The rewrite brought the managed rules back in line, so they are not flagged as edits.
    expect(log.text()).not.toMatch(/config\.yaml#\/rules \(edited/);
    expect(log.text()).toMatch(/docs\/notes\.md:1/);
    expect(readJson<Lock>(dir, ".agentic.lock").version).toBe("0.1.0");
  });

  it("delegates --to <tag> to that version through npx", async () => {
    const dir = await initialized();
    const { runner } = await kit(dir, ["upgrade", "--to", "v0.2.0", "--force"]);
    expect((runner as unknown as { calls: unknown[] }).calls).toContainEqual({
      command: "npx",
      args: ["-y", "github:przemekm1998/agentic-kit#v0.2.0", "upgrade", "--force"],
    });
  });

  it("refuses to downgrade a repo pinned to a newer version", async () => {
    const dir = await initialized();
    const config = readJson(dir, "agentic.config.json");
    write(dir, "agentic.config.json", JSON.stringify({ ...config, version: "9.0.0" }));
    const { code, log } = await kit(dir, ["upgrade", "--no-external"]);
    expect(code).toBe(1);
    expect(log.text()).toMatch(/newer than this CLI/);
  });
});
