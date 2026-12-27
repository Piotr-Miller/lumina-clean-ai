/**
 * Lists live pointers to archived changes — references to
 * `context/changes/<id>` whose folder has moved to `context/archive/<date>-<id>/`:
 *
 *   npm run check:pointers
 *
 * Exit codes: 0 none, 1 stale pointers found (each listed with the archive
 * folder to point at), 2 the scan could not run. The checker never writes;
 * pointers are repointed by hand. Rules and exemptions:
 * `scripts/lib/change-pointers.ts`.
 */
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { renderScanReport, scanRepo } from "./lib/change-pointers";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function main(): number {
  const args = process.argv.slice(2);
  if (args.length > 0) {
    console.error(`Unknown argument(s): ${args.join(", ")}. Usage: npm run check:pointers`);
    return 2;
  }
  const result = scanRepo(ROOT);
  console.log(renderScanReport(result));
  return result.stale.length > 0 ? 1 : 0;
}

try {
  process.exitCode = main();
} catch (error: unknown) {
  console.error(
    `check:pointers: could not scan ${ROOT}: ${error instanceof Error ? error.message : String(error)}. Nothing was checked.`,
  );
  process.exitCode = 2;
}
