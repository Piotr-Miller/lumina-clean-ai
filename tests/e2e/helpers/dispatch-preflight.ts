/**
 * dispatch-preflight.ts — prove, before a cloud spec submits anything, that
 * automatic dispatch is inert on this stack.
 *
 * Inserting a job fires `public.handle_queued_job()`, which POSTs the Edge
 * Function's `/start` when the Vault holds `edge_function_url` and
 * `db_webhook_secret` (supabase/migrations/20260608120000_jobs_webhook_vault.sql).
 * The hourly reaper reads the same pair. The cloud specs stub the pipeline and
 * rely on that trigger staying inert. On a stack wired for a live smoke, a test
 * job would reach `/start`, and from there a paid provider.
 *
 * The check is stricter than the trigger: either secret's NAME fails it, whatever
 * its value, and secret values are never read. A stack it cannot verify (a remote
 * URL, a CLI error, output it cannot parse) fails it too, with no skip switch
 * (change `cloud-e2e-teardown-guards`, Phase 2).
 *
 * It also proves the three parties use ONE stack (plan review F1): the CLI's
 * `db query --local` reads the stack `supabase status` reports, Playwright's clients
 * use `SUPABASE_URL`, and the Worker that serves create-job reads `.dev.vars`. All
 * three origins (scheme, host and port) must be equal, or a second stack on another
 * loopback port could pass the Vault check while the app writes jobs elsewhere.
 */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { defaultCliRunner, localQuery, repoRoot, type CliRunner } from "./supabase-cli";

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

const VAULT_NAMES_SQL =
  "select name from vault.secrets where name in ('edge_function_url', 'db_webhook_secret') order by name";

export interface DispatchPreflightDeps {
  /** The CLI runner for `supabase status` and `db query`. Defaults to the pinned CLI. */
  run?: CliRunner;
  /** The stack's API URL. Defaults to `process.env.SUPABASE_URL`. */
  supabaseUrl?: string;
  /** Reads the Worker's `.dev.vars`. Defaults to the file at the repository root; rejects when it is missing. */
  readDevVars?: () => Promise<string>;
}

const defaultReadDevVars = () => readFile(join(repoRoot, ".dev.vars"), "utf8");

/**
 * The value of `name` in dotenv-style text (`NAME=value` or `NAME="value"`), or
 * undefined. Only that one line is parsed. Nothing else in the text is kept, so
 * no other value (keys, secrets) can reach an error message.
 */
export function readEnvValue(text: string, name: string): string | undefined {
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (m?.[1] !== name) continue;
    const raw = m[2].trim();
    const quoted = /^(["'])(.*)\1$/.exec(raw);
    return quoted ? quoted[2] : raw;
  }
  return undefined;
}

function originOf(value: string | undefined): string | undefined {
  if (value === undefined || value === "") return undefined;
  try {
    return new URL(value).origin;
  } catch {
    return undefined;
  }
}

async function cliStackOrigin(caller: string, run: CliRunner): Promise<string> {
  let stdout: string;
  try {
    ({ stdout } = await run(["status", "-o", "env"]));
  } catch (err) {
    // Never echo the CLI's output here: `status -o env` prints the stack's keys.
    const code = (err as { code?: unknown }).code;
    const exit = typeof code === "number" || typeof code === "string" ? ` (exit ${String(code)})` : "";
    throw new Error(
      `${caller}: dispatch preflight cannot verify the stack: \`supabase status\` failed${exit}. ` +
        "Start the local stack with `npx supabase start`.",
    );
  }
  const origin = originOf(readEnvValue(stdout, "API_URL"));
  if (!origin) {
    throw new Error(`${caller}: dispatch preflight cannot verify the stack: \`supabase status\` reported no API_URL.`);
  }
  return origin;
}

/**
 * Resolves when the local Vault names neither dispatch secret. Throws otherwise,
 * naming the caller, what was found, the consequence and what to do. Call it from
 * `test.beforeAll`, so a failure stops the file before its first create-job.
 */
export async function assertDispatchInert(caller: string, deps: DispatchPreflightDeps = {}): Promise<void> {
  const url = "supabaseUrl" in deps ? deps.supabaseUrl : process.env.SUPABASE_URL;
  let hostname: string;
  try {
    hostname = new URL(url ?? "").hostname;
  } catch {
    throw new Error(
      `${caller}: dispatch preflight cannot verify the stack: SUPABASE_URL is missing or not a URL. ` +
        "A cloud spec submits jobs only after proving automatic dispatch is inert on the local stack.",
    );
  }
  // No E2E_ALLOW_REMOTE_SUPABASE escape here: `db query --local` cannot read a
  // remote project's Vault, and a hosted project is exactly where both secrets are set.
  if (!LOOPBACK_HOSTS.has(hostname)) {
    throw new Error(
      `${caller}: dispatch preflight refuses SUPABASE_URL host "${hostname}": it can only read the LOCAL ` +
        "Vault, so it cannot prove automatic dispatch is inert there. Cloud specs run only against the local stack, " +
        "even with E2E_ALLOW_REMOTE_SUPABASE=1.",
    );
  }

  // One stack: the CLI's, Playwright's and the Worker's origins must be equal.
  const run = deps.run ?? defaultCliRunner;
  const testOrigin = originOf(url);
  const cliOrigin = await cliStackOrigin(caller, run);
  let devVars: string;
  try {
    devVars = await (deps.readDevVars ?? defaultReadDevVars)();
  } catch {
    throw new Error(
      `${caller}: dispatch preflight cannot verify the stack: .dev.vars is missing or unreadable, so the Worker's ` +
        "database is unknown. Write SUPABASE_URL for the local stack into .dev.vars (tests/README.md).",
    );
  }
  const workerOrigin = originOf(readEnvValue(devVars, "SUPABASE_URL"));
  if (!workerOrigin) {
    throw new Error(
      `${caller}: dispatch preflight cannot verify the stack: .dev.vars has no SUPABASE_URL, so the Worker's ` +
        "database is unknown. Write SUPABASE_URL for the local stack into .dev.vars (tests/README.md).",
    );
  }
  if (testOrigin !== cliOrigin || workerOrigin !== cliOrigin) {
    throw new Error(
      `${caller}: dispatch preflight found more than one stack: the Supabase CLI checks ${cliOrigin}, ` +
        `SUPABASE_URL is ${testOrigin ?? "(unparseable)"} and .dev.vars sends the Worker to ${workerOrigin}. ` +
        "The Vault check would read one database while the app writes jobs to another. Point SUPABASE_URL and " +
        ".dev.vars at the stack `npx supabase status` reports, then re-run.",
    );
  }

  let rows: { name?: unknown }[];
  try {
    rows = await localQuery<{ name?: unknown }>(VAULT_NAMES_SQL, run);
  } catch (err) {
    throw new Error(`${caller}: dispatch preflight cannot verify the stack: ${(err as Error).message}`);
  }
  // The SQL already filters to the two names, so ANY row fails, and a row whose
  // name is not a string is unreadable, never evidence of an empty Vault (plan review F4).
  if (rows.some((row) => typeof row.name !== "string")) {
    throw new Error(
      `${caller}: dispatch preflight cannot verify the stack: the Vault query returned ${rows.length} row(s), ` +
        "at least one without a string name. It counts as possibly live, never as empty.",
    );
  }
  if (rows.length > 0) {
    const names = rows.map((row) => `"${String(row.name)}"`);
    throw new Error(
      `${caller}: automatic dispatch could be live: the local Vault holds ${names.join(" and ")}. ` +
        "A job this spec creates would be POSTed to the Edge Function's /start and could reach a paid provider " +
        "(Replicate or OpenAI). Run the cloud specs on a stack whose Vault has neither edge_function_url nor " +
        "db_webhook_secret: delete those rows from vault.secrets on the local stack, then re-run.",
    );
  }
}
