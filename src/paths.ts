import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

/** Library root. Every module in src/ (and dist/) sits one level below it. */
export const LIB_ROOT = fileURLToPath(new URL("..", import.meta.url));
export const TEMPLATES = path.join(LIB_ROOT, "templates");

const pkg = JSON.parse(readFileSync(path.join(LIB_ROOT, "package.json"), "utf8")) as {
  version: string;
  repository?: string;
};

export const LIB_VERSION = pkg.version;
/** `owner/repo` used to build `npx github:<repo>#<tag>` for `upgrade --to`. */
export const LIB_REPO = (pkg.repository ?? "").replace(/^github:/, "");

export const CONFIG_FILE = "agentic.config.json";
export const LOCK_FILE = ".agentic.lock";
export const LOCAL_FILE = ".agentic.local.json";

export class KitError extends Error {}
