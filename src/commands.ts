import fs from "node:fs";
import path from "node:path";
import {
  defaultSonar,
  initialValues,
  loadConfig,
  resolveConfig,
  saveConfig,
  type Config,
  type PackageManager,
  type RawConfig,
} from "./config.ts";
import { runOpenspec, syncExternalSkills, type Runner } from "./external.ts";
import { cloneLock, emptyLock, loadLock, refKey, saveLock, type Lock } from "./lock.ts";
import { pendingMigrations } from "./migrations.ts";
import { assertModules, buildDesired, isModule, MODULE_NAMES } from "./modules.ts";
import { CONFIG_FILE, KitError, LIB_REPO, LIB_ROOT, LIB_VERSION, LOCAL_FILE, LOCK_FILE } from "./paths.ts";
import { covers, reconcile, type Choice, type ReconcileOutcome, type Resolver } from "./reconcile.ts";
import { printResults, type Logger } from "./report.ts";
import { compareVersions } from "./semver.ts";
import { applySeed, refOf } from "./units.ts";
import { Workspace } from "./workspace.ts";

export interface Env {
  cwd: string;
  runner: Runner;
  log: Logger;
  /** Asks how to settle a conflict during `adopt`. */
  resolver?: Resolver;
}

interface SyncOptions {
  force?: boolean;
  dryRun?: boolean;
  resolver?: Resolver;
  noExternal?: boolean;
  openspec?: "init" | "update";
  verbose?: boolean;
}

/** Seeds, reconciles managed units, then runs OpenSpec and the skills CLI. Shared by every write command. */
async function sync(env: Env, ws: Workspace, config: Config, lock: Lock, opts: SyncOptions): Promise<ReconcileOutcome> {
  const desired = buildDesired(config);
  const outcome = await reconcile(ws, desired.units, lock, {
    unmanaged: config.raw.unmanaged ?? [],
    ...(opts.force ? { force: true } : {}),
    ...(opts.dryRun ? { dryRun: true } : {}),
    ...(opts.resolver ? { resolver: opts.resolver } : {}),
  });
  printResults(env.log, outcome.results, opts.verbose);
  if (opts.dryRun) return outcome;

  for (const seed of desired.seeds) {
    if (applySeed(ws, seed)) {
      env.log.info(`  + ${seed.path}${seed.kind === "line" ? ` (${seed.line})` : seed.kind === "entry" ? `#/${seed.pointer.join("/")}` : ""} (seeded once, repo-owned)`);
    }
  }
  ws.flush();
  if (outcome.kept.length > 0) {
    config.raw.unmanaged = [...(config.raw.unmanaged ?? []), ...outcome.kept];
    saveConfig(ws, config.raw);
  }
  lock.version = LIB_VERSION;
  saveLock(ws, lock);

  if (opts.noExternal) {
    env.log.info("  skipped openspec and the skills CLI (--no-external)");
  } else {
    syncExternalSkills(env.runner, ws.root, desired.external, lock, env.log);
    saveLock(ws, lock);
    if (opts.openspec === "init") runOpenspec(env.runner, ws.root, ["init", "--tools", "claude", "--no-animation", "."], env.log);
    if (opts.openspec === "update") runOpenspec(env.runner, ws.root, ["update", "."], env.log);
  }

  const touchedPackageJson = outcome.results.some(
    (r) => r.key.startsWith("package.json#/devDependencies") && ["added", "updated", "removed", "forced", "took"].includes(r.status)
  );
  if (touchedPackageJson) env.log.info(`\nDependencies changed: run ${config.values.packageManager} install`);
  const flagged = outcome.results.filter((r) => ["edited", "deleted", "conflict"].includes(r.status));
  if (flagged.length > 0) {
    env.log.warn(
      `${flagged.length} item(s) left unchanged because the repo changed them. Review with \`agentic-kit status\`, ` +
        `then rerun with --force to take the library version, or \`agentic-kit remove <path>\` to keep yours.`
    );
  }
  return outcome;
}

function requireState(ws: Workspace): { config: Config; lock: Lock } {
  const config = loadConfig(ws);
  if (!config) throw new KitError(`No ${CONFIG_FILE} here. Run \`agentic-kit init\` or \`agentic-kit adopt\`.`);
  const lock = loadLock(ws);
  if (!lock) throw new KitError(`No ${LOCK_FILE} here. Run \`agentic-kit adopt\` to start managing this repo.`);
  return { config, lock };
}

export async function init(
  env: Env,
  opts: { modules: string[]; noExternal?: boolean; verbose?: boolean }
): Promise<ReconcileOutcome> {
  const ws = new Workspace(env.cwd);
  if (ws.exists(CONFIG_FILE)) throw new KitError(`${CONFIG_FILE} already exists. Use \`agentic-kit upgrade\` or \`add\`.`);
  assertModules(opts.modules);
  const raw: RawConfig = { version: LIB_VERSION, modules: opts.modules, values: initialValues(env.cwd, opts.modules) };
  const config = resolveConfig(raw);

  const preview = await reconcile(ws, buildDesired(config).units, emptyLock(LIB_VERSION), { unmanaged: [], dryRun: true });
  const conflicts = preview.results.filter((r) => r.status === "conflict").map((r) => r.key);
  if (conflicts.length > 0) {
    throw new KitError(`This repo already has files the library manages:\n  ${conflicts.join("\n  ")}\nUse \`agentic-kit adopt\` instead.`);
  }

  env.log.info(`Initializing agentic-kit ${LIB_VERSION}${opts.modules.length ? ` with ${opts.modules.join(", ")}` : ""}`);
  saveConfig(ws, raw);
  const outcome = await sync(env, ws, config, emptyLock(LIB_VERSION), {
    openspec: "init",
    ...(opts.noExternal ? { noExternal: true } : {}),
    ...(opts.verbose ? { verbose: true } : {}),
  });
  printNotes(env, config);
  return outcome;
}

export async function adopt(
  env: Env,
  opts: { modules?: string[]; choice?: Choice; noExternal?: boolean; verbose?: boolean }
): Promise<ReconcileOutcome> {
  const ws = new Workspace(env.cwd);
  if (ws.exists(LOCK_FILE)) throw new KitError(`${LOCK_FILE} exists, so this repo is already managed. Use \`agentic-kit upgrade\`.`);
  const existing = loadConfig(ws);
  const modules = opts.modules ?? existing?.raw.modules ?? detectModules(ws);
  assertModules(modules);
  const raw: RawConfig = existing?.raw ?? { version: LIB_VERSION, modules, values: detectValues(ws, modules) };
  raw.modules = modules;
  raw.version = LIB_VERSION;
  if (modules.includes("sonar") && !raw.values?.sonar) raw.values = { ...raw.values, sonar: defaultSonar(env.cwd) };
  const config = resolveConfig(raw);
  buildDesired(config);

  env.log.info(`Adopting this repo into agentic-kit ${LIB_VERSION}${modules.length ? ` with ${modules.join(", ")}` : ""}`);
  const openspecExisted = ws.exists(".claude/skills/openspec-propose") || ws.exists(".claude/commands/opsx");
  for (const migration of pendingMigrations("0.0.0", LIB_VERSION)) {
    env.log.info(`Migration ${migration.version}: ${migration.description}`);
    migration.run({ ws, config, log: env.log });
  }
  warnAboutSymlinkedSkills(env, ws, config);
  saveConfig(ws, raw);

  const resolver = env.resolver ?? (opts.choice ? async () => opts.choice! : undefined);
  const outcome = await sync(env, ws, config, emptyLock(LIB_VERSION), {
    openspec: openspecExisted ? "update" : "init",
    ...(resolver ? { resolver } : {}),
    ...(opts.noExternal ? { noExternal: true } : {}),
    ...(opts.verbose ? { verbose: true } : {}),
  });
  printNotes(env, config);
  return outcome;
}

export async function upgrade(
  env: Env,
  opts: { to?: string; force?: boolean; noExternal?: boolean; verbose?: boolean; passthroughArgs?: string[] }
): Promise<ReconcileOutcome | number> {
  if (opts.to && compareVersions(opts.to, LIB_VERSION) !== 0) {
    const tag = opts.to.startsWith("v") ? opts.to : `v${opts.to}`;
    if (!LIB_REPO) throw new KitError(`package.json has no "repository", so --to cannot find the library.`);
    env.log.info(`Running agentic-kit ${tag} from github:${LIB_REPO}`);
    return env.runner.passthrough("npx", ["-y", `github:${LIB_REPO}#${tag}`, "upgrade", ...(opts.passthroughArgs ?? [])], env.cwd);
  }
  const ws = new Workspace(env.cwd);
  const { config, lock } = requireState(ws);
  if (compareVersions(config.raw.version, LIB_VERSION) > 0) {
    throw new KitError(
      `This repo is on agentic-kit ${config.raw.version}, newer than this CLI (${LIB_VERSION}). ` +
        `Run: npx github:${LIB_REPO}#v${config.raw.version} upgrade`
    );
  }
  env.log.info(`Upgrading agentic-kit ${lock.version} -> ${LIB_VERSION}`);
  for (const migration of pendingMigrations(lock.version, LIB_VERSION)) {
    env.log.info(`Migration ${migration.version}: ${migration.description}`);
    migration.run({ ws, config, log: env.log });
  }
  config.raw.version = LIB_VERSION;
  saveConfig(ws, config.raw);
  return sync(env, ws, config, lock, {
    openspec: "update",
    ...(opts.force ? { force: true } : {}),
    ...(opts.noExternal ? { noExternal: true } : {}),
    ...(opts.verbose ? { verbose: true } : {}),
  });
}

export async function add(env: Env, name: string, opts: { noExternal?: boolean } = {}): Promise<ReconcileOutcome> {
  const ws = new Workspace(env.cwd);
  const { config, lock } = requireState(ws);
  const raw = config.raw;
  if (isModule(name)) {
    if (raw.modules.includes(name)) env.log.info(`${name} is already enabled. Reapplying it.`);
    else raw.modules = MODULE_NAMES.filter((m) => m === name || raw.modules.includes(m));
    if (name === "sonar" && !raw.values?.sonar) raw.values = { ...raw.values, sonar: defaultSonar(env.cwd) };
  } else {
    const before = raw.unmanaged ?? [];
    const after = before.filter((u) => u !== name && u !== itemPath(name));
    if (after.length === before.length) {
      throw new KitError(`"${name}" is neither a module (${MODULE_NAMES.join(", ")}) nor an unmanaged item.`);
    }
    raw.unmanaged = after;
    if (after.length === 0) delete raw.unmanaged;
  }
  saveConfig(ws, raw);
  return sync(env, ws, resolveConfig(raw), lock, noExternal(opts));
}

export async function remove(env: Env, name: string, opts: { noExternal?: boolean } = {}): Promise<ReconcileOutcome> {
  const ws = new Workspace(env.cwd);
  const { config, lock } = requireState(ws);
  const raw = config.raw;
  if (isModule(name)) {
    if (!raw.modules.includes(name)) env.log.info(`${name} is not enabled.`);
    raw.modules = raw.modules.filter((m) => m !== name);
  } else {
    const target = itemPath(name);
    const keys = buildDesired(config).units.map((u) => refKey(refOf(u)));
    if (!keys.some((k) => covers(target, k))) {
      throw new KitError(`"${name}" is neither a module (${MODULE_NAMES.join(", ")}) nor a managed path.`);
    }
    raw.unmanaged = [...new Set([...(raw.unmanaged ?? []), target])];
    env.log.info(`Marking ${target} unmanaged. The repo owns it from now on.`);
  }
  saveConfig(ws, raw);
  return sync(env, ws, resolveConfig(raw), lock, noExternal(opts));
}

export async function status(env: Env, opts: { verbose?: boolean } = {}): Promise<ReconcileOutcome> {
  const ws = new Workspace(env.cwd);
  const { config, lock } = requireState(ws);
  const link = readLink(ws);
  env.log.info(`agentic-kit ${LIB_VERSION}${link ? ` (linked: ${LIB_ROOT})` : ""}`);
  env.log.info(`  config version ${config.raw.version}, lock version ${lock.version}`);
  env.log.info(`  modules: ${config.raw.modules.length ? config.raw.modules.join(", ") : "(core only)"}`);
  if (config.raw.unmanaged?.length) env.log.info(`  unmanaged: ${config.raw.unmanaged.join(", ")}`);

  const pending = pendingMigrations(lock.version, LIB_VERSION);
  env.log.info(pending.length ? `Pending migrations:` : `No pending migrations.`);
  for (const m of pending) env.log.info(`  ${m.version}: ${m.description}`);

  const desired = buildDesired(config);
  const externalDrift = [
    ...desired.external.filter((s) => lock.external[s.id] !== s.source).map((s) => `  + skill ${s.id} (${s.source})`),
    ...Object.keys(lock.external)
      .filter((id) => !desired.external.some((s) => s.id === id))
      .map((id) => `  - skill ${id}`),
  ];

  env.log.info(`Managed items (what upgrade would do):`);
  const outcome = await sync(env, ws, config, cloneLock(lock), { dryRun: true, ...(opts.verbose ? { verbose: true } : {}) });
  for (const line of externalDrift) env.log.info(line);
  return outcome;
}

export function link(env: Env, target: string): void {
  const ws = new Workspace(env.cwd);
  const abs = path.resolve(env.cwd, target);
  const pkgPath = path.join(abs, "package.json");
  const pkg = fs.existsSync(pkgPath) ? (JSON.parse(fs.readFileSync(pkgPath, "utf8")) as { name?: string }) : {};
  if (pkg.name !== "agentic-kit" || !fs.existsSync(path.join(abs, "src", "bin.ts"))) {
    throw new KitError(`${abs} is not an agentic-kit checkout.`);
  }
  ws.write(LOCAL_FILE, JSON.stringify({ link: abs }, null, 2) + "\n");
  applySeed(ws, { kind: "line", path: ".gitignore", line: LOCAL_FILE });
  env.log.info(`Linked to ${abs}. Commands in this repo now run that checkout's source. Undo with \`agentic-kit unlink\`.`);
}

export function unlink(env: Env): void {
  const ws = new Workspace(env.cwd);
  if (!ws.exists(LOCAL_FILE)) {
    env.log.info("Not linked.");
    return;
  }
  ws.remove(LOCAL_FILE);
  env.log.info("Unlinked. Commands use the installed library again.");
}

export function readLink(ws: Workspace): string | undefined {
  const text = ws.read(LOCAL_FILE);
  if (!text) return undefined;
  try {
    return (JSON.parse(text) as { link?: string }).link;
  } catch {
    throw new KitError(`${LOCAL_FILE} is not valid JSON.`);
  }
}

/** Short names for core items: a skill name, `explorer`, or `claude-md`. Anything else is a path. */
function itemPath(name: string): string {
  if (name === "explorer") return ".claude/agents/explorer.md";
  if (name === "claude-md") return ".claude/CLAUDE.md";
  if (/^[a-z0-9-]+$/.test(name)) return `.claude/skills/${name}`;
  return name.replace(/^\.\//, "");
}

function noExternal(opts: { noExternal?: boolean }): { noExternal?: boolean } {
  return opts.noExternal ? { noExternal: true } : {};
}

function printNotes(env: Env, config: Config): void {
  const notes = buildDesired(config).notes;
  if (notes.length === 0) return;
  env.log.info("");
  for (const note of notes) env.log.info(note);
}

function detectModules(ws: Workspace): string[] {
  const found: string[] = [];
  if (ws.exists("oxlint.config.ts") || ws.exists(".oxfmtrc.json")) found.push("lint-format");
  if (ws.exists(".jscpd.json")) found.push("jscpd");
  if (ws.exists("sonar-project.properties")) found.push("sonar");
  if (ws.read(".claude/agents/explorer.md")?.includes("mcp__webstorm__")) found.push("webstorm-mcp");
  return found;
}

/** Reads the values an existing repo already states, so adopt renders files that match. */
function detectValues(ws: Workspace, modules: readonly string[]): RawConfig["values"] {
  const values = initialValues(ws.root, modules) ?? {};
  const managers: Array<[string, PackageManager]> = [
    ["pnpm-lock.yaml", "pnpm"],
    ["yarn.lock", "yarn"],
    ["bun.lock", "bun"],
    ["package-lock.json", "npm"],
  ];
  const manager = managers.find(([file]) => ws.exists(file))?.[1];
  if (manager && manager !== "pnpm") values.packageManager = manager;

  const props = ws.read("sonar-project.properties");
  if (props) {
    const p = Object.fromEntries(
      props
        .split(/\r?\n/)
        .map((l) => l.match(/^\s*([\w.]+)\s*=\s*(.*)$/))
        .filter((m): m is RegExpMatchArray => m !== null)
        .map((m) => [m[1]!, m[2]!.trim()])
    );
    if (p["sonar.sources"]) values.sourceDir = p["sonar.sources"];
    if (p["sonar.test.inclusions"]) values.testGlob = p["sonar.test.inclusions"];
    if (modules.includes("sonar")) {
      values.sonar = {
        ...defaultSonar(ws.root),
        ...(p["sonar.projectKey"] ? { projectKey: p["sonar.projectKey"] } : {}),
        ...(p["sonar.host.url"] ? { hostUrl: p["sonar.host.url"] } : {}),
        ...(p["sonar.exclusions"] ? { exclusions: p["sonar.exclusions"].split(",").map((s) => s.trim()) } : {}),
      };
    }
  }
  return values;
}

function warnAboutSymlinkedSkills(env: Env, ws: Workspace, config: Config): void {
  const skills = new Set(
    buildDesired(config)
      .units.map((u) => u.path.match(/^\.claude\/skills\/([^/]+)\//)?.[1])
      .filter((s): s is string => s !== undefined)
  );
  for (const skill of skills) {
    const dir = ws.abs(`.claude/skills/${skill}`);
    if (fs.existsSync(dir) && fs.lstatSync(dir).isSymbolicLink()) {
      env.log.warn(
        `.claude/skills/${skill} is a symlink to ${fs.readlinkSync(dir)}, probably from the skills CLI. ` +
          `The library now manages ${skill}: replace the symlink with a real folder and drop "${skill}" from skills-lock.json, ` +
          `or \`skills update\` will overwrite it.`
      );
    }
  }
}


const SONAR_SERVER_ACTIONS: Record<string, readonly string[]> = {
  up: ["up", "-d", "--wait"],
  down: ["down"],
  status: ["ps"],
  logs: ["logs", "-f", "--tail", "100", "sonarqube"],
};

/** Runs the bundled SonarQube Community Build compose file. Not tied to any repo, so it needs no config. */
export function sonarServer(env: Env, action: string | undefined): number {
  const args = action ? SONAR_SERVER_ACTIONS[action] : undefined;
  if (!args) throw new KitError("Usage: agentic-kit sonar-server <up|down|status|logs>");
  const compose = path.join(LIB_ROOT, "server", "sonarqube", "compose.yaml");
  const code = env.runner.passthrough("docker", ["compose", "-f", compose, ...args], env.cwd);
  if (code === 0 && action === "up") {
    env.log.info(
      "SonarQube is up at http://localhost:9000 (first start can take a minute). Log in as admin/admin and change the password,\n" +
        "then create a token under My Account > Security and `export SONAR_TOKEN=<token>`."
    );
  }
  return code;
}
