import fs from "node:fs";
import readline from "node:readline/promises";
import { parseArgs } from "node:util";
import { createTwoFilesPatch } from "diff";
import * as commands from "./commands.ts";
import { processRunner, type Runner } from "./external.ts";
import { moduleSummaries } from "./modules.ts";
import { KitError, LIB_REPO, LIB_ROOT, LIB_VERSION } from "./paths.ts";
import type { Choice, ConflictInfo, Resolver } from "./reconcile.ts";
import { color, consoleLogger, type Logger } from "./report.ts";
import { Workspace } from "./workspace.ts";

const HELP = `agentic-kit ${LIB_VERSION}

Usage: npx github:${LIB_REPO || "<owner>/agentic-kit"} <command> [options]

Commands:
  init [-m mod,...]        Set up an empty repo: config, lock, core files, chosen modules, openspec init
  adopt [-m mod,...]       Start managing an existing repo. Differing files are diffed and resolved one by one
  upgrade [--to <tag>]     Run migrations, update untouched managed files, flag edited ones, openspec update
  add <module|item>        Enable a module, or hand an unmanaged item back to the library
  remove <module|item>     Disable a module, or mark a managed item (skill name, explorer, claude-md, path) unmanaged
  status                   Show drift, local edits and pending migrations
  sonar-server <up|down|status|logs>
                           Run a local SonarQube Community Build in Docker (shared by all repos)
  link <path>              Run this repo's commands from a local library checkout, so edits show live
  unlink                   Stop using the linked checkout

Options:
  -m, --modules <list>     Comma-separated modules for init/adopt
  --force                  upgrade/add: overwrite items the repo edited
  --take | --keep | --local  adopt: settle every conflict the same way without asking
  --no-external            Skip openspec and the skills CLI (offline)
  -v, --verbose            Also list unchanged items
  -h, --help, --version
`;

export interface MainOptions {
  cwd?: string;
  runner?: Runner;
  log?: Logger;
  resolver?: Resolver;
}

export async function main(argv: readonly string[], options: MainOptions = {}): Promise<number> {
  const cwd = options.cwd ?? process.cwd();
  const runner = options.runner ?? processRunner;
  const log = options.log ?? consoleLogger;
  let rl: readline.Interface | undefined;
  try {
    const { values: flags, positionals } = parseArgs({
      args: [...argv],
      allowPositionals: true,
      options: {
        modules: { type: "string", short: "m" },
        to: { type: "string" },
        force: { type: "boolean" },
        take: { type: "boolean" },
        keep: { type: "boolean" },
        local: { type: "boolean" },
        "no-external": { type: "boolean" },
        verbose: { type: "boolean", short: "v" },
        help: { type: "boolean", short: "h" },
        version: { type: "boolean" },
      },
    });
    const [command, arg] = positionals;
    if (flags.version) return print(log, LIB_VERSION);
    if (flags.help || !command) return print(log, HELP + "\nModules:\n" + moduleSummaries().map((m) => `  ${m.name.padEnd(14)} ${m.summary}`).join("\n"));

    const delegated = delegateToLink(command, argv, cwd, runner);
    if (delegated !== undefined) return delegated;

    const noExternal = flags["no-external"] ? { noExternal: true } : {};
    const verbose = flags.verbose ? { verbose: true } : {};
    const modules = flags.modules?.split(",").map((m) => m.trim()).filter(Boolean);
    const choice: Choice | undefined = flags.take ? "take" : flags.keep ? "keep" : flags.local ? "local" : undefined;
    let resolver = options.resolver;
    if (!resolver && !choice && command === "adopt" && process.stdin.isTTY) {
      rl = readline.createInterface({ input: process.stdin, output: process.stdout });
      resolver = promptResolver(rl, log);
    }
    const env: commands.Env = { cwd, runner, log, ...(resolver ? { resolver } : {}) };

    switch (command) {
      case "init":
        await commands.init(env, { modules: modules ?? [], ...noExternal, ...verbose });
        return 0;
      case "adopt":
        await commands.adopt(env, { ...(modules ? { modules } : {}), ...(choice ? { choice } : {}), ...noExternal, ...verbose });
        return 0;
      case "upgrade": {
        const passthroughArgs = argv.filter((a, i) => a !== "--to" && argv[i - 1] !== "--to" && !a.startsWith("--to="));
        const res = await commands.upgrade(env, {
          ...(flags.to ? { to: flags.to } : {}),
          ...(flags.force ? { force: true } : {}),
          ...noExternal,
          ...verbose,
          passthroughArgs: passthroughArgs.filter((a) => a !== "upgrade"),
        });
        return typeof res === "number" ? res : 0;
      }
      case "add":
      case "remove":
        if (!arg) throw new KitError(`Usage: agentic-kit ${command} <module|item>`);
        await commands[command](env, arg, noExternal);
        return 0;
      case "status":
        await commands.status(env, verbose);
        return 0;
      case "sonar-server":
        return commands.sonarServer(env, arg);
      case "link":
        if (!arg) throw new KitError("Usage: agentic-kit link <path-to-agentic-kit-checkout>");
        commands.link(env, arg);
        return 0;
      case "unlink":
        commands.unlink(env);
        return 0;
      default:
        throw new KitError(`Unknown command "${command}". Run with --help.`);
    }
  } catch (error) {
    if (error instanceof KitError || (error as { code?: string }).code?.startsWith("ERR_PARSE_ARGS")) {
      log.warn((error as Error).message);
      return 1;
    }
    throw error;
  } finally {
    rl?.close();
  }
}

/** When the repo is linked to a checkout other than this one, rerun the command from that checkout's source. */
function delegateToLink(command: string, argv: readonly string[], cwd: string, runner: Runner): number | undefined {
  if (command === "link" || command === "unlink" || process.env.AGENTIC_KIT_LINKED) return undefined;
  const target = commands.readLink(new Workspace(cwd));
  if (!target) return undefined;
  if (!fs.existsSync(target)) throw new KitError(`Linked checkout ${target} is missing. Run \`agentic-kit unlink\`.`);
  if (fs.realpathSync(target) === fs.realpathSync(LIB_ROOT)) return undefined;
  // Node strips types natively, so the checkout's source runs without a build step.
  const entry = process.features.typescript ? `${target}/src/bin.ts` : `${target}/bin/agentic-kit.js`;
  return runner.passthrough(process.execPath, [entry, ...argv], cwd, { AGENTIC_KIT_LINKED: "1" });
}

function promptResolver(rl: readline.Interface, log: Logger): Resolver {
  return async (conflict: ConflictInfo) => {
    log.info(`\n${color("1", conflict.key)} differs from the library version:`);
    const patch = createTwoFilesPatch(`repo/${conflict.key}`, `library/${conflict.key}`, conflict.current, conflict.desired, "", "", {
      context: 2,
    });
    for (const line of patch.split("\n").slice(2)) {
      log.info(line.startsWith("+") ? color("32", line) : line.startsWith("-") ? color("31", line) : line);
    }
    const options = [
      "[t] take the library version",
      "[k] keep the repo version (mark it unmanaged)",
      ...(conflict.canLocal ? ["[l] move the repo version to local.md and take the library version"] : []),
    ];
    for (;;) {
      const answer = (await rl.question(`${options.join("\n")}\n> `)).trim().toLowerCase();
      if (answer === "t") return "take";
      if (answer === "k") return "keep";
      if (answer === "l" && conflict.canLocal) return "local";
    }
  };
}

function print(log: Logger, text: string): number {
  log.info(text);
  return 0;
}
