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

export type EnvLookup = { kind: "none" } | { kind: "one"; value: string } | { kind: "many"; count: number };

const escapeRe = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Every assignment of `name` in dotenv-style text, as Wrangler's dotenv would see
 * it: `NAME=value`, `NAME: value`, with or without an `export ` prefix. One
 * assignment is read with dotenv's quote handling: a single- or double-quoted
 * value is taken between its quotes, an unquoted one up to a `#` comment and
 * trimmed. More than one is reported as `many`, never resolved: dotenv takes the
 * last and a reader that took the first would check a different stack (impl
 * review F1). Only that name's lines are parsed, so no other value (keys,
 * secrets) can reach an error message.
 */
export function lookupEnv(text: string, name: string): EnvLookup {
  const line = new RegExp(`^\\s*(?:export\\s+)?${escapeRe(name)}\\s*(?:=|:\\s)(.*)$`);
  const values: string[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const m = line.exec(raw);
    if (!m) continue;
    const rest = m[1].trim();
    const quoted = /^(["'])(.*?)\1\s*(?:#.*)?$/.exec(rest);
    values.push(quoted ? quoted[2] : (rest.split("#", 1)[0] ?? "").trim());
  }
  if (values.length > 1) return { kind: "many", count: values.length };
  return values.length === 1 ? { kind: "one", value: values[0] } : { kind: "none" };
}

/** The single value of `name`, or undefined when there is none. Throws `onMany` when assigned more than once. */
function singleEnvValue(text: string, name: string, onMany: (count: number) => Error): string | undefined {
  const found = lookupEnv(text, name);
  if (found.kind === "many") throw onMany(found.count);
  return found.kind === "one" ? found.value : undefined;
}

/**
 * The Worker's SUPABASE_URL from raw `.dev.vars` text, or a reason to refuse
 * (impl re-review F3). No dotenv parse: Wrangler bundles its own dotenv, so a
 * shared parser would only move the disagreement. Instead every whole-word
 * occurrence of SUPABASE_URL anywhere in the text counts (a line, a comment, a
 * value): any assignment of that key contains the token, so a mistake here can
 * only over-count. Exactly one occurrence is allowed, and it must sit on one
 * canonical line, `[export ]SUPABASE_URL=<url>`, with optional matching quotes
 * and nothing after but whitespace or a comment. No value from the text is ever
 * returned in a reason.
 */
export function readWorkerSupabaseUrl(
  text: string,
): { ok: true; value: string } | { ok: false; reason: "missing" | "repeated" | "not_canonical"; count: number } {
  const count = (text.match(/(?<![\w.-])SUPABASE_URL(?![\w.-])/g) ?? []).length;
  if (count === 0) return { ok: false, reason: "missing", count };
  if (count > 1) return { ok: false, reason: "repeated", count };
  const canonical = /^(?:export )?SUPABASE_URL=(?:"([^"\r\n]*)"|'([^'\r\n]*)'|([^\s#"'][^\s#]*))[ \t]*(?:#.*)?$/;
  for (const line of text.split(/\r?\n/)) {
    if (!/(?<![\w.-])SUPABASE_URL(?![\w.-])/.test(line)) continue;
    const m = canonical.exec(line);
    if (!m) break;
    // A group outside the matched alternative is undefined at runtime, whatever its static type.
    const [, doubleQuoted, singleQuoted, bare] = m as (string | undefined)[];
    return { ok: true, value: doubleQuoted ?? singleQuoted ?? bare ?? "" };
  }
  return { ok: false, reason: "not_canonical", count };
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
  const origin = originOf(
    singleEnvValue(
      stdout,
      "API_URL",
      (count) =>
        new Error(
          `${caller}: dispatch preflight cannot verify the stack: \`supabase status\` reported API_URL ${count} times.`,
        ),
    ),
  );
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
  const worker = readWorkerSupabaseUrl(devVars);
  if (!worker.ok && worker.reason === "repeated") {
    throw new Error(
      `${caller}: dispatch preflight cannot verify the stack: .dev.vars mentions SUPABASE_URL ${worker.count} times. ` +
        "Wrangler may read another assignment than this check, so which database the Worker writes to is ambiguous. " +
        "Keep exactly one line `SUPABASE_URL=<url>`, pointing at the stack `npx supabase status` reports, and no other " +
        "mention of it (comments included), then re-run.",
    );
  }
  if (!worker.ok && worker.reason === "not_canonical") {
    throw new Error(
      `${caller}: dispatch preflight cannot verify the stack: the SUPABASE_URL line in .dev.vars is not one canonical ` +
        "line `[export ]SUPABASE_URL=<url>` (optional matching quotes, then only whitespace or a comment). Rewrite it " +
        "that way, then re-run.",
    );
  }
  const workerOrigin = originOf(worker.ok ? worker.value : undefined);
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
