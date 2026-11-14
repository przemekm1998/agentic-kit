import path from "node:path";
import { CONFIG_FILE, KitError, LOCAL_FILE } from "./paths.ts";
import type { Workspace } from "./workspace.ts";

export type PackageManager = "pnpm" | "npm" | "yarn" | "bun";

export interface Values {
  sourceDir: string;
  testGlob: string;
  glossaryPath: string;
  packageManager: PackageManager;
  /** Build and vendor folders that lint, format and duplication checks skip. */
  ignore: string[];
  lint: { plugins: string[] };
  jscpd: { formats: string[] };
  sonar: { projectKey: string; hostUrl: string; exclusions: string[]; mcpUrl?: string };
  /** Pinned commits for skills installed by reference, keyed by GitHub `owner/repo`. */
  skillRefs: Record<string, string>;
}

/** The hand-edited file as stored. Only `version` and `modules` are required. */
export interface RawConfig {
  version: string;
  modules: string[];
  values?: Partial<Values> & Record<string, unknown>;
  /** Managed paths (or `path#key` entries) the repo has taken over. The CLI leaves them alone. */
  unmanaged?: string[];
}

export interface Config {
  raw: RawConfig;
  values: Values;
}

export const DEFAULT_VALUES: Values = {
  sourceDir: "src",
  testGlob: "**/*.test.ts",
  glossaryPath: "openspec/GLOSSARY.md",
  packageManager: "pnpm",
  ignore: ["node_modules", "build", "dist", "coverage"],
  lint: { plugins: ["typescript", "unicorn", "oxc", "import"] },
  jscpd: { formats: ["typescript", "tsx", "javascript", "jsx"] },
  sonar: { projectKey: "", hostUrl: "http://localhost:9000", exclusions: ["**/node_modules/**", "build/**"] },
  skillRefs: {
    "kucherenko/jscpd": "b79927a32fbfa38f9580c224d679c8ef855c1d5f",
    "cursor/plugins": "3dbd22ff12742fb28c9700b9760baa29ed41dc13",
  },
};

export function resolveConfig(raw: RawConfig): Config {
  if (typeof raw.version !== "string" || !Array.isArray(raw.modules)) {
    throw new KitError(`${CONFIG_FILE} needs a "version" string and a "modules" array`);
  }
  return { raw, values: deepMerge(DEFAULT_VALUES, raw.values ?? {}) as Values };
}

export function loadConfig(ws: Workspace): Config | undefined {
  const text = ws.read(CONFIG_FILE);
  if (text === undefined) return undefined;
  try {
    return resolveConfig(JSON.parse(text) as RawConfig);
  } catch (error) {
    if (error instanceof KitError) throw error;
    throw new KitError(`${CONFIG_FILE} is not valid JSON: ${(error as Error).message}`);
  }
}

export function saveConfig(ws: Workspace, raw: RawConfig): void {
  ws.write(CONFIG_FILE, JSON.stringify(raw, null, 2) + "\n");
}

/** Values written into a fresh config, so the repo sees the knobs it will most likely change. */
export function initialValues(root: string, modules: readonly string[]): RawConfig["values"] {
  const values: RawConfig["values"] = {
    sourceDir: DEFAULT_VALUES.sourceDir,
    testGlob: DEFAULT_VALUES.testGlob,
    glossaryPath: DEFAULT_VALUES.glossaryPath,
  };
  if (modules.includes("sonar")) values.sonar = defaultSonar(root);
  return values;
}

export function defaultSonar(root: string): Values["sonar"] {
  return { ...DEFAULT_VALUES.sonar, projectKey: path.basename(root) };
}

export interface LocalConfig {
  link?: string;
}

export function loadLocal(ws: Workspace): LocalConfig {
  const text = ws.read(LOCAL_FILE);
  return text ? (JSON.parse(text) as LocalConfig) : {};
}

function deepMerge(base: unknown, over: unknown): unknown {
  if (isPlainObject(base) && isPlainObject(over)) {
    const out: Record<string, unknown> = { ...base };
    for (const [k, v] of Object.entries(over)) out[k] = k in base ? deepMerge(base[k], v) : v;
    return out;
  }
  return over === undefined ? base : over;
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}
