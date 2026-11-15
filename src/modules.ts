import fs from "node:fs";
import path from "node:path";
import YAML from "yaml";
import type { Config, Values } from "./config.ts";
import { KitError, TEMPLATES } from "./paths.ts";
import { render, squeezeBlankLines, type RenderContext } from "./render.ts";
import type { Seed, Unit } from "./units.ts";

/** A skill installed by reference through the `skills` CLI instead of being copied. */
export interface ExternalSkill {
  id: string;
  /** Source argument for `skills add`, pinned to a commit. */
  source: string;
  /** `--skill` names to pick from the source. Empty when the source points at one skill. */
  skills: string[];
}

export interface Desired {
  units: Unit[];
  seeds: Seed[];
  external: ExternalSkill[];
  notes: string[];
}

interface ModuleDef {
  name: string;
  summary: string;
  build(ctx: BuildContext): Partial<Desired>;
}

interface BuildContext {
  values: Values;
  render: RenderContext;
  run: string;
}

export const PLUGIN_ID = "mattpocock-skills@claude-plugins-official";
const SETTINGS = ".claude/settings.json";
const PKG = "package.json";

const core: ModuleDef = {
  name: "core",
  summary: "Skills, explorer agent, CLAUDE.md block, OpenSpec rules, glossary and the mattpocock-skills plugin",
  build(ctx) {
    const openspec = YAML.parse(render(readTemplate("core/openspec-config.yaml.tmpl"), ctx.render)) as Record<
      string,
      unknown
    >;
    return {
      units: [
        ...filesFrom("core", ctx),
        {
          kind: "block",
          path: ".claude/CLAUDE.md",
          content: squeezeBlankLines(render(readTemplate("core/claude-md.md.tmpl"), ctx.render)),
        },
        ...Object.entries(openspec).map(
          ([key, value]): Unit => ({ kind: "entry", path: "openspec/config.yaml", pointer: [key], value })
        ),
        { kind: "entry", path: SETTINGS, pointer: ["enabledPlugins", PLUGIN_ID], value: true },
      ],
      seeds: [
        { kind: "file", path: ctx.values.glossaryPath, content: readTemplate("core/GLOSSARY.md") },
        {
          kind: "entry",
          path: "openspec/config.yaml",
          pointer: ["context"],
          value: render(readTemplate("core/openspec-context.md.tmpl"), ctx.render),
        },
        { kind: "line", path: ".gitignore", line: ".claude/settings.local.json" },
        { kind: "line", path: ".gitignore", line: ".agentic.local.json" },
      ],
      external: [
        {
          // cursor/plugins has no license, so unslop is installed by reference rather than redistributed.
          id: "unslop",
          source: `https://github.com/cursor/plugins/tree/${ctx.values.skillRefs["cursor/plugins"]}/harness/pstack/claude-code/skills/unslop`,
          skills: [],
        },
      ],
      notes: [
        `The ${PLUGIN_ID} plugin must be installed once per machine. If it is not, run:`,
        `  claude plugin marketplace add anthropics/claude-plugins-official   (only if \`claude plugin marketplace list\` lacks it)`,
        `  claude plugin install ${PLUGIN_ID}`,
      ],
    };
  },
};

const sonar: ModuleDef = {
  name: "sonar",
  summary: "SonarQube scan script, project properties, read-only SonarQube MCP server",
  build(ctx) {
    if (!ctx.values.sonar.projectKey) throw new KitError(`values.sonar.projectKey is required by the sonar module`);
    return {
      units: [
        ...filesFrom("sonar", ctx),
        {
          kind: "entry",
          path: ".mcp.json",
          pointer: ["mcpServers", "sonarqube"],
          value: {
            type: "stdio",
            command: "docker",
            args: [
              "run",
              "--init",
              "--pull=always",
              "-i",
              "--rm",
              "-e",
              "SONARQUBE_TOKEN",
              "-e",
              "SONARQUBE_URL",
              "-e",
              "SONARQUBE_READ_ONLY",
              "sonarsource/sonarqube-mcp",
            ],
            env: {
              SONARQUBE_TOKEN: "${SONAR_TOKEN}",
              SONARQUBE_URL: sonarMcpUrl(ctx.values),
              SONARQUBE_READ_ONLY: "true",
            },
          },
        },
        allow("sonarqube-mcp", "mcp__sonarqube__*"),
        allow("sonar-script", `Bash(${ctx.run} sonar)`),
        script("sonar", "sonar-scanner-npm"),
        devDependency("@sonar/scan", "^5.1.0"),
      ],
      seeds: [{ kind: "line", path: ".gitignore", line: ".scannerwork/" }],
      notes: [
        "sonar: start a local server with `agentic-kit sonar-server up`, create a token in SonarQube (My Account > Security), and export SONAR_TOKEN before starting Claude Code. See the README, \"SonarQube server\".",
      ],
    };
  },
};

const jscpd: ModuleDef = {
  name: "jscpd",
  summary: "Copy-paste detection with jscpd and the dry-refactoring skill",
  build(ctx) {
    return {
      units: [...filesFrom("jscpd", ctx), script("dup", "jscpd"), devDependency("jscpd", "^5.4.3")],
      external: [
        {
          id: "jscpd-skills",
          source: `kucherenko/jscpd@${ctx.values.skillRefs["kucherenko/jscpd"]}`,
          // dry-refactoring links to the jscpd skill for the option reference, so both are installed.
          skills: ["dry-refactoring", "jscpd"],
        },
      ],
    };
  },
};

const lintFormat: ModuleDef = {
  name: "lint-format",
  summary: "oxlint and oxfmt configs, scripts, and a hook that fixes and formats each edited file",
  build(ctx) {
    return {
      units: [
        ...filesFrom("lint-format", ctx),
        script("lint", "oxlint"),
        script("lint:fix", "oxlint --fix"),
        script("format", "oxfmt"),
        script("format:check", "oxfmt --check"),
        devDependency("eslint-plugin-sonarjs", "^4.2.2"),
        devDependency("oxfmt", "^0.78.0"),
        devDependency("oxlint", "^1.93.0"),
        {
          kind: "entry",
          path: SETTINGS,
          pointer: ["hooks", "PostToolUse"],
          itemId: "lint-format",
          value: {
            matcher: "Edit|Write",
            hooks: [
              {
                type: "command",
                command:
                  "file=$(jq -r '.tool_input.file_path'); npx oxlint --fix --no-error-on-unmatched-pattern \"$file\"; npx oxfmt --no-error-on-unmatched-pattern \"$file\"",
              },
            ],
          },
        },
      ],
      notes: ["lint-format: the PostToolUse hook needs `jq` on PATH."],
    };
  },
};

const webstormMcp: ModuleDef = {
  name: "webstorm-mcp",
  summary: "WebStorm MCP guidance in CLAUDE.md, and WebStorm search tools for the explorer agent",
  build(ctx) {
    return { units: [] };
  },
};

/** Opt-in modules in the order their sections appear. Keep it stable so diffs stay small. */
export const MODULES: readonly ModuleDef[] = [lintFormat, jscpd, sonar, webstormMcp];
export const MODULE_NAMES = MODULES.map((m) => m.name);

export function isModule(name: string): boolean {
  return MODULE_NAMES.includes(name);
}

export function assertModules(names: readonly string[]): void {
  const unknown = names.filter((n) => !isModule(n));
  if (unknown.length > 0) {
    throw new KitError(`Unknown module(s): ${unknown.join(", ")}. Available: ${MODULE_NAMES.join(", ")}`);
  }
}

export function moduleSummaries(): Array<{ name: string; summary: string }> {
  return [core, ...MODULES].map(({ name, summary }) => ({ name, summary }));
}

/** Everything the library wants in the repo for this config. */
export function buildDesired(config: Config): Desired {
  assertModules(config.raw.modules);
  const values = config.values;
  const enabled = new Set(config.raw.modules);
  const run = runCommand(values);
  const ctx: BuildContext = {
    values,
    run,
    render: { modules: enabled, data: { values, derived: derive(values, run) } },
  };
  const desired: Desired = { units: [], seeds: [], external: [], notes: [] };
  for (const mod of [core, ...MODULES.filter((m) => enabled.has(m.name))]) {
    const part = mod.build(ctx);
    desired.units.push(...(part.units ?? []));
    desired.seeds.push(...(part.seeds ?? []));
    desired.external.push(...(part.external ?? []));
    desired.notes.push(...(part.notes ?? []));
  }
  return desired;
}

export function runCommand(values: Values): string {
  return values.packageManager === "npm" || values.packageManager === "bun"
    ? `${values.packageManager} run`
    : values.packageManager;
}

function derive(values: Values, run: string): Record<string, unknown> {
  const lockfiles = { pnpm: "pnpm-lock.yaml", npm: "package-lock.json", yarn: "yarn.lock", bun: "bun.lock" };
  return {
    run,
    formatIgnore: [...values.ignore, ".claude", ".agents", "openspec", "*.md", lockfiles[values.packageManager]],
    jscpdIgnore: [values.testGlob, ...values.ignore.map((dir) => `**/${dir}/**`)],
    sonarMcpUrl: sonarMcpUrl(values),
  };
}

/** The MCP server runs in Docker, where localhost is the container, so point it at the host. */
function sonarMcpUrl(values: Values): string {
  return values.sonar.mcpUrl ?? values.sonar.hostUrl.replace(/\/\/(localhost|127\.0\.0\.1)\b/, "//host.docker.internal");
}

function allow(itemId: string, rule: string): Unit {
  return { kind: "entry", path: SETTINGS, pointer: ["permissions", "allow"], itemId, value: rule };
}

function script(name: string, command: string): Unit {
  return { kind: "entry", path: PKG, pointer: ["scripts", name], value: command };
}

function devDependency(name: string, range: string): Unit {
  return { kind: "entry", path: PKG, pointer: ["devDependencies", name], value: range };
}

function readTemplate(rel: string): string {
  return fs.readFileSync(path.join(TEMPLATES, rel), "utf8");
}

/** Every file under templates/<module>/files, at the same path in the repo. `.tmpl` files are rendered. */
function filesFrom(moduleDir: string, ctx: BuildContext): Unit[] {
  const root = path.join(TEMPLATES, moduleDir, "files");
  const files = fs.readdirSync(root, { recursive: true, withFileTypes: true }).filter((e) => e.isFile());
  return files
    .map((entry) => path.relative(root, path.join(entry.parentPath, entry.name)).split(path.sep).join("/"))
    .sort()
    .map((rel): Unit => {
      const raw = fs.readFileSync(path.join(root, rel), "utf8");
      return rel.endsWith(".tmpl")
        ? { kind: "file", path: rel.slice(0, -".tmpl".length), content: render(raw, ctx.render) }
        : { kind: "file", path: rel, content: raw };
    });
}
