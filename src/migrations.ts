import fs from "node:fs";
import path from "node:path";
import type { Config } from "./config.ts";
import type { Logger } from "./report.ts";
import { compareVersions } from "./semver.ts";
import type { Workspace } from "./workspace.ts";

export interface MigrationContext {
  ws: Workspace;
  config: Config;
  log: Logger;
}

/**
 * A migration moves files and rewrites references before the version's files are reconciled,
 * so a rename shows up as a rename, not as a deletion plus a local edit.
 */
export interface Migration {
  version: string;
  description: string;
  run(ctx: MigrationContext): void;
}

export const MIGRATIONS: readonly Migration[] = [
  {
    version: "0.1.0",
    description: "Move GLOSSARY.md into openspec/ and update references in openspec/config.yaml",
    run({ ws, config, log }) {
      const target = config.values.glossaryPath;
      if (target === "GLOSSARY.md" || !ws.exists("GLOSSARY.md")) return;
      if (ws.exists(target)) {
        log.warn(`Both GLOSSARY.md and ${target} exist. Merge them by hand, then delete GLOSSARY.md.`);
        return;
      }
      ws.rename("GLOSSARY.md", target);
      log.info(`  moved GLOSSARY.md -> ${target}`);

      const configYaml = ws.read("openspec/config.yaml");
      if (configYaml !== undefined) {
        const updated = configYaml.replace(BARE_GLOSSARY, target);
        if (updated !== configYaml) {
          ws.write("openspec/config.yaml", updated);
          log.info(`  updated references in openspec/config.yaml`);
        }
      }
      const others = findReferences(ws.root, ["openspec/config.yaml", ".claude/CLAUDE.md", target]);
      if (others.length > 0) {
        log.warn(`Other files still mention GLOSSARY.md. Update them to ${target}:\n${others.map((o) => "    " + o).join("\n")}`);
      }
    },
  },
];

const BARE_GLOSSARY = /(?<![\w/.-])GLOSSARY\.md/g;

export function pendingMigrations(from: string, to: string): Migration[] {
  return MIGRATIONS.filter((m) => compareVersions(m.version, from) > 0 && compareVersions(m.version, to) <= 0);
}

const SKIP_DIRS = new Set(["node_modules", ".git", "build", "dist", "coverage", ".react-router", ".scannerwork"]);

/** `path:line` for each bare GLOSSARY.md mention in text files, outside the files already handled. */
function findReferences(root: string, handled: readonly string[]): string[] {
  const hits: string[] = [];
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      const rel = path.relative(root, full).split(path.sep).join("/");
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name)) walk(full);
        continue;
      }
      if (!entry.isFile() || handled.includes(rel) || fs.statSync(full).size > 1_000_000) continue;
      const text = fs.readFileSync(full, "utf8");
      if (text.includes("\0")) continue;
      text.split("\n").forEach((line, i) => {
        if (BARE_GLOSSARY.test(line)) hits.push(`${rel}:${i + 1}`);
        BARE_GLOSSARY.lastIndex = 0;
      });
    }
  };
  walk(root);
  return hits;
}
