import { spawnSync } from "node:child_process";
import type { Lock } from "./lock.ts";
import type { ExternalSkill } from "./modules.ts";
import type { Logger } from "./report.ts";

export interface RunResult {
  code: number;
  output: string;
}

/** Runs external programs. Injected so tests never reach the network. */
export interface Runner {
  run(command: string, args: readonly string[], cwd: string): RunResult;
  /** Runs with the terminal attached and returns the exit code. */
  passthrough(command: string, args: readonly string[], cwd: string, env?: NodeJS.ProcessEnv): number;
}

export const processRunner: Runner = {
  run(command, args, cwd) {
    const res = spawnSync(command, args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    if (res.error) return { code: 127, output: res.error.message };
    return { code: res.status ?? 1, output: `${res.stdout ?? ""}${res.stderr ?? ""}` };
  },
  passthrough(command, args, cwd, env) {
    const res = spawnSync(command, args, { cwd, stdio: "inherit", env: { ...process.env, ...env } });
    return res.error ? 127 : (res.status ?? 1);
  },
};

/** Runs the OpenSpec CLI, falling back to npx when it is not on PATH. */
export function runOpenspec(runner: Runner, cwd: string, args: readonly string[], log: Logger): boolean {
  let res = runner.run("openspec", args, cwd);
  if (res.code === 127) res = runner.run("npx", ["-y", "@fission-ai/openspec@latest", ...args], cwd);
  if (res.code !== 0) {
    log.warn(`openspec ${args.join(" ")} failed (exit ${res.code}). Run it by hand.\n${indent(res.output.trim())}`);
    return false;
  }
  log.info(`  openspec ${args[0]} done`);
  return true;
}

/** Adds, re-pins and removes skills installed by reference, recording each source in the lock. */
export function syncExternalSkills(
  runner: Runner,
  cwd: string,
  wanted: readonly ExternalSkill[],
  lock: Lock,
  log: Logger
): void {
  const wantedIds = new Set(wanted.map((s) => s.id));
  for (const skill of wanted) {
    if (lock.external[skill.id] === skill.source) continue;
    const args = ["-y", "skills", "add", skill.source, ...skill.skills.flatMap((s) => ["--skill", s]), "-a", "claude-code", "-y"];
    const res = runner.run("npx", args, cwd);
    if (res.code === 0) {
      lock.external[skill.id] = skill.source;
      log.info(`  + skill ${skill.id} (${skill.source})`);
    } else {
      log.warn(`Could not install skill ${skill.id}. Run: npx ${args.join(" ")}\n${indent(res.output.trim())}`);
    }
  }
  for (const id of Object.keys(lock.external)) {
    if (wantedIds.has(id)) continue;
    const names = id === "jscpd-skills" ? ["dry-refactoring", "jscpd"] : [id];
    const args = ["-y", "skills", "remove", ...names, "-a", "claude-code", "-y"];
    const res = runner.run("npx", args, cwd);
    if (res.code === 0) {
      delete lock.external[id];
      log.info(`  - skill ${id}`);
    } else {
      log.warn(`Could not remove skill ${id}. Run: npx ${args.join(" ")}`);
    }
  }
}

function indent(text: string): string {
  return text
    .split("\n")
    .slice(-15)
    .map((l) => "    " + l)
    .join("\n");
}
