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
 */
import { localQuery, type CliRunner } from "./supabase-cli";

export const DISPATCH_SECRET_NAMES = ["edge_function_url", "db_webhook_secret"] as const;

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

const VAULT_NAMES_SQL =
  "select name from vault.secrets where name in ('edge_function_url', 'db_webhook_secret') order by name";

export interface DispatchPreflightDeps {
  /** The CLI runner `localQuery` uses. Defaults to the pinned CLI. */
  run?: CliRunner;
  /** The stack's API URL. Defaults to `process.env.SUPABASE_URL`. */
  supabaseUrl?: string;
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

  const rows = await localQuery<{ name: unknown }>(VAULT_NAMES_SQL, deps.run);
  const found = DISPATCH_SECRET_NAMES.filter((name) => rows.some((row) => row.name === name));
  if (found.length > 0) {
    throw new Error(
      `${caller}: automatic dispatch could be live: the local Vault holds ${found.map((n) => `"${n}"`).join(" and ")}. ` +
        "A job this spec creates would be POSTed to the Edge Function's /start and could reach a paid provider " +
        "(Replicate or OpenAI). Run the cloud specs on a stack whose Vault has neither edge_function_url nor " +
        "db_webhook_secret: delete those rows from vault.secrets on the local stack, then re-run.",
    );
  }
}
