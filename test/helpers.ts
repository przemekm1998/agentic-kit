import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { main } from "../src/cli.ts";
import type { Runner } from "../src/external.ts";
import type { Resolver } from "../src/reconcile.ts";
import type { Logger } from "../src/report.ts";

export const FIXTURES = path.join(import.meta.dirname, "fixtures");

export function tempRepo(): string {
  return fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "agentic-kit-"));
}

export interface Call {
  command: string;
  args: string[];
}

export function fakeRunner(): Runner & { calls: Call[] } {
  const calls: Call[] = [];
  return {
    calls,
    run(command, args) {
      calls.push({ command, args: [...args] });
      return { code: 0, output: "" };
    },
    passthrough(command, args) {
      calls.push({ command, args: [...args] });
      return 0;
    },
  };
}

export function captureLog(): Logger & { lines: string[]; text(): string } {
  const lines: string[] = [];
  return {
    lines,
    info: (m) => lines.push(m),
    warn: (m) => lines.push("WARN " + m),
    text: () => lines.join("\n"),
  };
}

export async function kit(
  cwd: string,
  argv: string[],
  extra: { runner?: Runner; resolver?: Resolver } = {}
): Promise<{ code: number; log: ReturnType<typeof captureLog>; runner: Runner }> {
  const log = captureLog();
  const runner = extra.runner ?? fakeRunner();
  const code = await main(argv, { cwd, runner, log, ...(extra.resolver ? { resolver: extra.resolver } : {}) });
  return { code, log, runner };
}

/** Every file under `root` with its content, skipping nothing. Symlinks are followed. */
export function snapshotTree(root: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else out[path.relative(root, full).split(path.sep).join("/")] = fs.readFileSync(full, "utf8");
    }
  };
  walk(root);
  return out;
}

export function read(root: string, rel: string): string {
  return fs.readFileSync(path.join(root, rel), "utf8");
}

export function readJson<T = Record<string, unknown>>(root: string, rel: string): T {
  return JSON.parse(read(root, rel)) as T;
}

export function write(root: string, rel: string, content: string): void {
  fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  fs.writeFileSync(path.join(root, rel), content);
}
