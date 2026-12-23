/**
 * supabase-cli.ts — run ONE SQL statement against the LOCAL stack through the
 * pinned Supabase CLI (`supabase db query --local -o json`), as the database owner.
 *
 * It exists for reads the service role cannot make, such as `vault.secrets`:
 * `vault` is not an exposed PostgREST schema and no RPC reads it. The integration
 * suite has the same reader (`privilegedQuery` in tests/jobs.rls.test.ts), but
 * `tests/env.ts` cannot be imported here: it has side effects at import time.
 *
 * Side-effect free: the process runner is a parameter, so a unit test drives the
 * parsing with no CLI and no database (change `cloud-e2e-teardown-guards`, Phase 2).
 */
import { execFile } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

/** Runs the CLI with these arguments and resolves to its stdout. Rejects on a non-zero exit. */
export type CliRunner = (args: string[]) => Promise<{ stdout: string }>;

const execFileAsync = promisify(execFile);
/** The repository root: the CLI runs from here, and `.dev.vars` lives here. */
export const repoRoot = fileURLToPath(new URL("../../../", import.meta.url));

/**
 * The pinned CLI from this checkout, run by this Node binary, from the repository
 * root so it binds to this repository's supabase/config.toml.
 */
export const defaultCliRunner: CliRunner = async (args) => {
  const cli = createRequire(import.meta.url).resolve("supabase/dist/supabase.js");
  const { stdout } = await execFileAsync(process.execPath, [cli, ...args], {
    cwd: repoRoot,
    maxBuffer: 16 * 1024 * 1024,
  });
  return { stdout };
};

/**
 * Resolves to the statement's rows. `-o json` prints one of two shapes: a bare
 * array in a plain shell, or `{ boundary, rows, warning }` when the CLI detects an
 * AI agent in the environment. Both are accepted. A CLI failure, or output with no
 * JSON, throws with the SQL and the CLI's stderr. It never resolves to "no rows"
 * for output it could not read.
 */
export async function localQuery<T = Record<string, unknown>>(
  sql: string,
  run: CliRunner = defaultCliRunner,
): Promise<T[]> {
  let stdout: string;
  try {
    ({ stdout } = await run(["db", "query", "--local", "-o", "json", sql]));
  } catch (err) {
    const e = err as { stderr?: unknown; message?: unknown };
    const stderr = typeof e.stderr === "string" ? e.stderr.trim() : "";
    const message = typeof e.message === "string" ? e.message : String(err);
    throw new Error(`localQuery: the Supabase CLI failed for [${sql}]: ${stderr !== "" ? stderr : message}`);
  }
  const starts = [stdout.indexOf("["), stdout.indexOf("{")].filter((i) => i >= 0);
  if (starts.length === 0) {
    throw new Error(`localQuery: no JSON in the Supabase CLI output for [${sql}]: ${stdout.trim()}`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(stdout.slice(Math.min(...starts)));
  } catch (err) {
    throw new Error(`localQuery: unparseable Supabase CLI output for [${sql}]: ${(err as Error).message}`);
  }
  if (Array.isArray(parsed)) return parsed as T[];
  if (parsed !== null && typeof parsed === "object" && Array.isArray((parsed as { rows?: unknown }).rows)) {
    return (parsed as { rows: T[] }).rows;
  }
  throw new Error(`localQuery: the Supabase CLI output for [${sql}] is neither a row array nor { rows }`);
}
