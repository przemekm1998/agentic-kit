import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { fakeRunner, kit, read, readJson, snapshotTree, tempRepo, write } from "./helpers.ts";
import type { Lock } from "../src/lock.ts";

const userPackageJson = {
  name: "consumer",
  version: "1.0.0",
  scripts: { build: "tsc", test: "vitest" },
  devDependencies: { typescript: "^5.0.0", vitest: "^3.0.0" },
};
const userSettings = {
  permissions: { allow: ["Bash(git status)"], deny: ["Read(.env)"] },
  hooks: { PostToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: "echo ok" }] }] },
  model: "opus",
};
const userMcp = { mcpServers: { other: { command: "other-server" } } };

async function repoWithUserFiles(): Promise<string> {
  const dir = tempRepo();
  write(dir, "package.json", JSON.stringify(userPackageJson, null, 4) + "\n");
  write(dir, ".claude/settings.json", JSON.stringify(userSettings, null, 2) + "\n");
  write(dir, ".mcp.json", JSON.stringify(userMcp, null, 2) + "\n");
  await kit(dir, ["init", "--no-external"]);
  return dir;
}

/** The whole tree minus the config, whose `values` keep the module's settings after remove. */
/** Seeded `.gitignore` lines are added once and never removed, so they are left out of the comparison. */
function stateWithoutConfig(dir: string): Record<string, string> {
  const { "agentic.config.json": _config, ".gitignore": _ignore, ...rest } = snapshotTree(dir);
  return rest;
}

describe("shared JSON files", () => {
  it("keep unmanaged keys through add, upgrade and remove", async () => {
    const dir = await repoWithUserFiles();
    for (const argv of [["add", "sonar"], ["add", "lint-format"], ["add", "jscpd"], ["upgrade"], ["remove", "sonar"]]) {
      expect((await kit(dir, [...argv, "--no-external"])).code).toBe(0);
      const pkg = readJson<typeof userPackageJson>(dir, "package.json");
      expect(pkg).toMatchObject(userPackageJson);
      const settings = readJson<typeof userSettings & { enabledPlugins: unknown }>(dir, ".claude/settings.json");
      expect(settings.model).toBe("opus");
      expect(settings.permissions.deny).toEqual(["Read(.env)"]);
      expect(settings.permissions.allow).toContain("Bash(git status)");
      expect(settings.hooks.PostToolUse[0]).toEqual(userSettings.hooks.PostToolUse[0]);
      expect(readJson<typeof userMcp>(dir, ".mcp.json").mcpServers.other).toEqual(userMcp.mcpServers.other);
    }
    // Indentation of the repo's package.json is preserved.
    expect(read(dir, "package.json")).toMatch(/^ {4}"name"/m);
    // lint-format's hook was appended after the repo's own hook.
    expect(readJson<typeof userSettings>(dir, ".claude/settings.json").hooks.PostToolUse).toHaveLength(2);
  });

  it("inserts devDependencies in sorted order when the map is sorted", async () => {
    const dir = await repoWithUserFiles();
    await kit(dir, ["add", "jscpd", "--no-external"]);
    expect(Object.keys(readJson<typeof userPackageJson>(dir, "package.json").devDependencies)).toEqual([
      "jscpd",
      "typescript",
      "vitest",
    ]);
  });
});

describe("add and remove", () => {
  it("add sonar then remove sonar returns the repo to its prior state", async () => {
    const dir = await repoWithUserFiles();
    const before = stateWithoutConfig(dir);
    await kit(dir, ["add", "sonar", "--no-external"]);
    expect(fs.existsSync(`${dir}/sonar-project.properties`)).toBe(true);
    expect(readJson<{ mcpServers: Record<string, unknown> }>(dir, ".mcp.json").mcpServers).toHaveProperty("sonarqube");
    await kit(dir, ["remove", "sonar", "--no-external"]);
    expect(stateWithoutConfig(dir)).toEqual(before);
    expect(readJson(dir, "agentic.config.json")).toMatchObject({ modules: [] });
  });

  it("works when the shared files did not exist before", async () => {
    const dir = tempRepo();
    await kit(dir, ["init", "--no-external"]);
    const before = stateWithoutConfig(dir);
    await kit(dir, ["add", "sonar", "--no-external"]);
    await kit(dir, ["remove", "sonar", "--no-external"]);
    expect(stateWithoutConfig(dir)).toEqual(before);
    expect(fs.existsSync(`${dir}/.mcp.json`)).toBe(false);
    expect(fs.existsSync(`${dir}/package.json`)).toBe(false);
  });

  it("remove leaves a module file the repo edited and stops managing it", async () => {
    const dir = await repoWithUserFiles();
    await kit(dir, ["add", "jscpd", "--no-external"]);
    write(dir, ".jscpd.json", "{}\n");
    const { log } = await kit(dir, ["remove", "jscpd", "--no-external"]);
    expect(read(dir, ".jscpd.json")).toBe("{}\n");
    expect(log.text()).toMatch(/\.jscpd\.json \(no longer managed; edited locally/);
    expect(readJson<Lock>(dir, ".agentic.lock").files).not.toHaveProperty([".jscpd.json"]);
  });

  it("remove coding-standards marks it unmanaged and later upgrades leave it alone", async () => {
    const dir = await repoWithUserFiles();
    await kit(dir, ["remove", "coding-standards", "--no-external"]);
    expect(readJson(dir, "agentic.config.json")).toMatchObject({ unmanaged: [".claude/skills/coding-standards"] });
    expect(readJson<Lock>(dir, ".agentic.lock").files).not.toHaveProperty([".claude/skills/coding-standards/SKILL.md"]);
    write(dir, ".claude/skills/coding-standards/SKILL.md", "# Our standards\n");
    const { log } = await kit(dir, ["upgrade", "--no-external"]);
    expect(read(dir, ".claude/skills/coding-standards/SKILL.md")).toBe("# Our standards\n");
    expect(log.text()).not.toMatch(/coding-standards/);

    await kit(dir, ["add", "coding-standards", "--no-external", "--force"]);
    expect(readJson(dir, "agentic.config.json")).not.toHaveProperty("unmanaged");
  });

  it("removing jscpd uninstalls its referenced skills", async () => {
    const dir = tempRepo();
    const runner = fakeRunner();
    await kit(dir, ["init", "-m", "jscpd"], { runner });
    await kit(dir, ["remove", "jscpd"], { runner });
    expect(runner.calls.at(-1)).toEqual({
      command: "npx",
      args: ["-y", "skills", "remove", "dry-refactoring", "jscpd", "-a", "claude-code", "-y"],
    });
    expect(readJson<Lock>(dir, ".agentic.lock").external).not.toHaveProperty("jscpd-skills");
  });
});

describe("status", () => {
  it("lists local edits, pending migrations and missing external skills without writing", async () => {
    const dir = tempRepo();
    await kit(dir, ["init", "--no-external"]);
    write(dir, ".claude/agents/explorer.md", "edited\n");
    const lock = readJson<Lock>(dir, ".agentic.lock");
    write(dir, ".agentic.lock", JSON.stringify({ ...lock, version: "0.0.0" }));
    const before = snapshotTree(dir);
    const { log } = await kit(dir, ["status"]);
    expect(snapshotTree(dir)).toEqual(before);
    expect(log.text()).toMatch(/explorer\.md \(edited locally/);
    expect(log.text()).toMatch(/0\.1\.0: /);
    expect(log.text()).toMatch(/\+ skill unslop/);
  });
});

describe("link", () => {
  it("records the checkout locally and reruns commands from its source", async () => {
    const lib = tempRepo();
    write(lib, "package.json", JSON.stringify({ name: "agentic-kit" }));
    write(lib, "src/bin.ts", "");
    const dir = tempRepo();
    await kit(dir, ["init", "--no-external"]);
    await kit(dir, ["link", lib]);
    expect(readJson(dir, ".agentic.local.json")).toEqual({ link: lib });
    expect(read(dir, ".gitignore")).toContain(".agentic.local.json");

    const runner = fakeRunner();
    await kit(dir, ["status"], { runner });
    expect(runner.calls).toHaveLength(1);
    expect(runner.calls[0]!.command).toBe(process.execPath);
    expect(runner.calls[0]!.args).toEqual([`${lib}/src/bin.ts`, "status"]);

    await kit(dir, ["unlink"]);
    expect(fs.existsSync(`${dir}/.agentic.local.json`)).toBe(false);
  });

  it("rejects a path that is not an agentic-kit checkout", async () => {
    const { code } = await kit(tempRepo(), ["link", tempRepo()]);
    expect(code).toBe(1);
  });
});

describe("sonar-server", () => {
  it("runs docker compose against the bundled file", async () => {
    const dir = tempRepo();
    const runner = fakeRunner();
    const { code } = await kit(dir, ["sonar-server", "up"], { runner });
    expect(code).toBe(0);
    const call = runner.calls.at(-1);
    expect(call?.command).toBe("docker");
    expect(call?.args.slice(0, 2)).toEqual(["compose", "-f"]);
    expect(call?.args.slice(3)).toEqual(["up", "-d", "--wait"]);
    expect(fs.existsSync(call?.args[2] ?? "")).toBe(true);
  });

  it("rejects an unknown action", async () => {
    expect((await kit(tempRepo(), ["sonar-server", "nope"])).code).toBe(1);
  });
});

describe("sonar module", () => {
  it("ignores the scanner's output folder", async () => {
    const dir = tempRepo();
    await kit(dir, ["init", "--no-external", "-m", "sonar"]);
    expect(read(dir, ".gitignore")).toContain(".scannerwork/");
  });
});
