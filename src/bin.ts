import { pathToFileURL } from "node:url";
import { main } from "./cli.ts";

export function run(): void {
  main(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    (error: unknown) => {
      console.error(error);
      process.exitCode = 1;
    }
  );
}

// Run directly (`node src/bin.ts`) when a consumer repo is linked to this checkout.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) run();
