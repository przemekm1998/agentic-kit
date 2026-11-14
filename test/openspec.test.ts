import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { processRunner, type Runner } from "../src/external.ts";
import { parse } from "yaml";
import { fakeRunner, kit, read, tempRepo } from "./helpers.ts";

const hasOpenspec = spawnSync("openspec", ["--version"]).status === 0;

/** Real openspec, fake everything else (the skills CLI needs the network). */
function openspecOnly(): Runner {
  const fake = fakeRunner();
  return {
    run: (command, args, cwd) => (command === "openspec" ? processRunner.run(command, args, cwd) : fake.run(command, args, cwd)),
    passthrough: fake.passthrough,
  };
}

describe.skipIf(!hasOpenspec)("openspec integration", () => {
  it("openspec init keeps the library config and validates it", async () => {
    const dir = tempRepo();
    const { code } = await kit(dir, ["init"], { runner: openspecOnly() });
    expect(code).toBe(0);
    expect(spawnSync("openspec", ["validate", "--all", "--no-interactive"], { cwd: dir }).status).toBe(0);

    spawnSync("openspec", ["new", "change", "probe"], { cwd: dir });
    const proposal = spawnSync("openspec", ["instructions", "proposal", "--change", "probe"], { cwd: dir, encoding: "utf8" });
    // The library's rules reach openspec's instructions for a new change.
    const rules = (parse(read(dir, "openspec/config.yaml")) as { rules: { proposal: string[] } }).rules.proposal;
    expect(rules.length).toBeGreaterThan(0);
    expect(proposal.status).toBe(0);
    for (const rule of rules) expect(proposal.stdout).toContain(rule);

    const upgrade = await kit(dir, ["upgrade"], { runner: openspecOnly() });
    expect(upgrade.log.text()).toContain("openspec update done");
  });
});
