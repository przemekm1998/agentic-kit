import type { Result, Status } from "./reconcile.ts";

export interface Logger {
  info(message: string): void;
  warn(message: string): void;
}

export const consoleLogger: Logger = {
  info: (m) => console.log(m),
  warn: (m) => console.warn(color("33", "! " + m)),
};

const LABELS: Record<Status, { mark: string; text: string; tone: string }> = {
  added: { mark: "+", text: "added", tone: "32" },
  updated: { mark: "~", text: "updated", tone: "36" },
  unchanged: { mark: "=", text: "unchanged", tone: "2" },
  adopted: { mark: "=", text: "matches library, now managed", tone: "32" },
  removed: { mark: "-", text: "removed", tone: "31" },
  edited: { mark: "!", text: "edited locally, left unchanged", tone: "33" },
  deleted: { mark: "!", text: "deleted locally, left missing", tone: "33" },
  conflict: { mark: "!", text: "exists with different content, left unchanged (adopt or --force)", tone: "33" },
  released: { mark: "·", text: "no longer managed", tone: "2" },
  forced: { mark: "~", text: "overwritten (--force)", tone: "35" },
  took: { mark: "~", text: "library version taken", tone: "36" },
  kept: { mark: "·", text: "repo version kept, marked unmanaged", tone: "2" },
  localized: { mark: "~", text: "repo version moved to local.md, library version taken", tone: "36" },
};

export function printResults(log: Logger, results: readonly Result[], verbose = false): void {
  const shown = results.filter((r) => verbose || r.status !== "unchanged");
  for (const r of shown) {
    const label = LABELS[r.status];
    log.info(`  ${color(label.tone, label.mark)} ${r.key} ${color("2", `(${label.text}${r.detail ? `; ${r.detail}` : ""})`)}`);
  }
  const unchanged = results.length - shown.length;
  if (unchanged > 0) log.info(color("2", `  ${unchanged} managed item(s) unchanged`));
}

export function color(code: string, text: string): string {
  return process.stdout.isTTY && !process.env.NO_COLOR ? `\x1b[${code}m${text}\x1b[0m` : text;
}
