import { describe, expect, it, vi } from "vitest";
import {
  assertDispatchInert,
  lookupEnv,
  readWorkerSupabaseUrl,
  type DispatchPreflightDeps,
} from "./e2e/helpers/dispatch-preflight";
import type { CliRunner } from "./e2e/helpers/supabase-cli";

/**
 * Pins the cloud specs' dispatch preflight (tests/e2e/helpers/dispatch-preflight.ts)
 * with an injected CLI runner, URL and `.dev.vars`, so neither a database nor a
 * browser is needed (change `cloud-e2e-teardown-guards`, Phase 2, and plan review
 * F1/F4). The rule it protects: a cloud spec never submits a job on a stack whose
 * Vault could dispatch it to a paid provider, it checks the same stack the app
 * writes to, and a stack it cannot verify counts as unsafe, never as safe.
 */
const LOCAL = "http://127.0.0.1:54321";
const CALLER = "some-cloud.spec.ts";
const SECRET = "sb_secret_DO_NOT_LEAK";

function statusEnv(apiUrl: string | null): string {
  const lines = [
    `ANON_KEY="anon-${SECRET}"`,
    `SERVICE_ROLE_KEY="${SECRET}"`,
    `DB_URL="postgresql://postgres:postgres@127.0.0.1:54322/postgres"`,
  ];
  if (apiUrl !== null) lines.splice(1, 0, `API_URL="${apiUrl}"`);
  return `${lines.join("\n")}\n`;
}

function bareArray(rows: unknown[]): string {
  return `Connecting to local database...\n${JSON.stringify(rows)}`;
}

function named(names: string[]): string {
  return bareArray(names.map((name) => ({ name })));
}

interface Setup {
  status?: string | Error;
  query?: string | Error;
  devVars?: string | Error;
  supabaseUrl?: string | undefined;
}

/** A runner that answers `status -o env` and `db query`, with the rest of the deps. */
function deps(setup: Setup = {}): DispatchPreflightDeps & { run: ReturnType<typeof vi.fn<CliRunner>> } {
  const status = setup.status ?? statusEnv(LOCAL);
  const query = setup.query ?? named([]);
  const devVars = setup.devVars ?? `SUPABASE_URL=${LOCAL}\nSUPABASE_SERVICE_ROLE_KEY=${SECRET}\n`;
  const answer = (out: string | Error) =>
    out instanceof Error ? Promise.reject(out) : Promise.resolve({ stdout: out });
  const run = vi.fn<CliRunner>((args) => answer(args[0] === "status" ? status : query));
  return {
    run,
    supabaseUrl: "supabaseUrl" in setup ? setup.supabaseUrl : LOCAL,
    readDevVars: () => (devVars instanceof Error ? Promise.reject(devVars) : Promise.resolve(devVars)),
  };
}

async function failure(d: DispatchPreflightDeps): Promise<Error> {
  const error = await assertDispatchInert(CALLER, d).then(
    () => null,
    (e: unknown) => e as Error,
  );
  if (!error) throw new Error("expected the preflight to fail");
  expect(error.message).toContain(CALLER);
  expect(error.message).not.toContain(SECRET);
  return error;
}

function queryCalls(run: ReturnType<typeof vi.fn<CliRunner>>) {
  return run.mock.calls.filter(([args]) => args[0] === "db");
}

describe("assertDispatchInert — the Vault", () => {
  it("passes when one stack is in use and the Vault names neither dispatch secret, reading names only", async () => {
    const d = deps();
    await expect(assertDispatchInert(CALLER, d)).resolves.toBeUndefined();
    const [query] = queryCalls(d.run);
    expect(query[0].slice(0, 5)).toEqual(["db", "query", "--local", "-o", "json"]);
    const sql = query[0].at(-1) ?? "";
    expect(sql).toMatch(/^select name from vault\.secrets/);
    expect(sql).not.toMatch(/decrypted_secret/);
  });

  it.each(["edge_function_url", "db_webhook_secret"])("fails when only %s is present, and names it", async (name) => {
    const other = name === "edge_function_url" ? "db_webhook_secret" : "edge_function_url";
    const error = await failure(deps({ query: named([name]) }));
    expect(error.message).toContain(`holds "${name}".`);
    expect(error.message).not.toContain(`holds "${other}"`);
    expect(error.message).toMatch(/paid provider/);
    expect(error.message).toMatch(/neither edge_function_url nor db_webhook_secret/);
  });

  it("fails when both are present, and names both", async () => {
    const error = await failure(deps({ query: named(["db_webhook_secret", "edge_function_url"]) }));
    expect(error.message).toContain('holds "db_webhook_secret" and "edge_function_url"');
  });

  it("parses the { rows } wrapper the CLI prints when it detects an agent", async () => {
    const wrapped = (names: string[]) =>
      `Connecting to local database...\n${JSON.stringify({ boundary: "b", rows: names.map((name) => ({ name })), warning: "w" })}`;
    await expect(assertDispatchInert(CALLER, deps({ query: wrapped([]) }))).resolves.toBeUndefined();
    const error = await failure(deps({ query: wrapped(["edge_function_url"]) }));
    expect(error.message).toContain('holds "edge_function_url"');
  });

  it("fails on a row with no name, [{}], instead of reading it as an empty Vault", async () => {
    const error = await failure(deps({ query: bareArray([{}]) }));
    expect(error.message).toMatch(/returned 1 row\(s\), at least one without a string name/);
  });

  it("fails on a row whose name is not a string", async () => {
    const error = await failure(deps({ query: bareArray([{ name: 5 }]) }));
    expect(error.message).toMatch(/without a string name/);
  });

  it("fails, never passes, when the Vault query fails", async () => {
    const error = await failure(
      deps({ query: Object.assign(new Error("exit 1"), { stderr: "failed to connect to postgres" }) }),
    );
    expect(error.message).toMatch(/Supabase CLI failed.*failed to connect to postgres/);
  });

  it("fails, never passes, when the output carries no JSON", async () => {
    const error = await failure(deps({ query: "Connecting to local database...\n" }));
    expect(error.message).toMatch(/no JSON/);
  });

  it("fails on a JSON object that is not the { rows } wrapper", async () => {
    const error = await failure(deps({ query: '{"boundary":"b"}' }));
    expect(error.message).toMatch(/neither a row array nor \{ rows \}/);
  });
});

describe("assertDispatchInert — one stack", () => {
  it("fails closed when .dev.vars assigns SUPABASE_URL twice, even if the first matches, before reading the Vault", async () => {
    const d = deps({ devVars: `SUPABASE_URL=${LOCAL}\nexport SUPABASE_URL="http://127.0.0.1:55321"\n` });
    const error = await failure(d);
    expect(error.message).toMatch(/\.dev\.vars mentions SUPABASE_URL 2 times/);
    expect(error.message).not.toContain("55321");
    expect(queryCalls(d.run)).toHaveLength(0);
  });

  it("accepts a single quoted or exported SUPABASE_URL in .dev.vars", async () => {
    await expect(
      assertDispatchInert(CALLER, deps({ devVars: `export SUPABASE_URL='${LOCAL}' # local\n` })),
    ).resolves.toBeUndefined();
  });

  it("fails on a port mismatch between the CLI's stack and SUPABASE_URL, before reading the Vault", async () => {
    const d = deps({ status: statusEnv("http://127.0.0.1:64321") });
    const error = await failure(d);
    expect(error.message).toMatch(
      /more than one stack: the Supabase CLI checks http:\/\/127\.0\.0\.1:64321, SUPABASE_URL is http:\/\/127\.0\.0\.1:54321/,
    );
    expect(queryCalls(d.run)).toHaveLength(0);
  });

  it("fails when .dev.vars sends the Worker to another stack", async () => {
    const d = deps({ devVars: 'SUPABASE_URL="http://127.0.0.1:55321"\n' });
    const error = await failure(d);
    expect(error.message).toMatch(/\.dev\.vars sends the Worker to http:\/\/127\.0\.0\.1:55321/);
    expect(queryCalls(d.run)).toHaveLength(0);
  });

  it("fails when the hosts differ even on one port (localhost is not 127.0.0.1)", async () => {
    const error = await failure(deps({ supabaseUrl: "http://localhost:54321" }));
    expect(error.message).toMatch(/more than one stack/);
  });

  it("fails closed when .dev.vars is missing", async () => {
    const error = await failure(deps({ devVars: Object.assign(new Error("ENOENT"), { code: "ENOENT" }) }));
    expect(error.message).toMatch(/\.dev\.vars is missing or unreadable/);
  });

  it("fails closed when .dev.vars has no SUPABASE_URL", async () => {
    const error = await failure(deps({ devVars: `SUPABASE_KEY=${SECRET}\n` }));
    expect(error.message).toMatch(/\.dev\.vars has no SUPABASE_URL/);
  });

  it("fails closed when supabase status reports no API_URL, and prints none of its other values", async () => {
    const error = await failure(deps({ status: statusEnv(null) }));
    expect(error.message).toMatch(/reported no API_URL/);
  });

  it("fails closed when supabase status fails, without echoing its output", async () => {
    const error = await failure(
      deps({ status: Object.assign(new Error(`Command failed\n${SECRET}`), { code: 1, stderr: SECRET }) }),
    );
    expect(error.message).toMatch(/`supabase status` failed \(exit 1\)/);
  });

  it("refuses a remote URL without running the CLI, even with E2E_ALLOW_REMOTE_SUPABASE=1", async () => {
    vi.stubEnv("E2E_ALLOW_REMOTE_SUPABASE", "1");
    try {
      const d = deps({ supabaseUrl: "https://abcdefgh.supabase.co" });
      const error = await failure(d);
      expect(error.message).toMatch(/refuses SUPABASE_URL host "abcdefgh\.supabase\.co"/);
      expect(d.run).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("refuses a missing SUPABASE_URL without running the CLI", async () => {
    const d = deps({ supabaseUrl: undefined });
    const error = await failure(d);
    expect(error.message).toMatch(/SUPABASE_URL is missing/);
    expect(d.run).not.toHaveBeenCalled();
  });
});

describe("lookupEnv", () => {
  it("reads a single plain, quoted or exported value, and only the named line", () => {
    expect(lookupEnv("A=1\nSUPABASE_URL=http://x:1\n", "SUPABASE_URL")).toEqual({ kind: "one", value: "http://x:1" });
    expect(lookupEnv('SUPABASE_URL="http://x:1"', "SUPABASE_URL")).toEqual({ kind: "one", value: "http://x:1" });
    expect(lookupEnv("SUPABASE_URL='http://x:1' # local", "SUPABASE_URL")).toEqual({
      kind: "one",
      value: "http://x:1",
    });
    expect(lookupEnv("export SUPABASE_URL=http://x:1 # local\r\n", "SUPABASE_URL")).toEqual({
      kind: "one",
      value: "http://x:1",
    });
    expect(lookupEnv('SUPABASE_URL="http://x:1#frag"', "SUPABASE_URL")).toEqual({
      kind: "one",
      value: "http://x:1#frag",
    });
    expect(lookupEnv("MY_SUPABASE_URL=http://y:2\nSUPABASE_URL_2=z", "SUPABASE_URL")).toEqual({ kind: "none" });
  });

  it("reports every assignment form as a duplicate: plain, export prefix and the colon form", () => {
    expect(lookupEnv("SUPABASE_URL=a\nexport SUPABASE_URL=b", "SUPABASE_URL")).toEqual({ kind: "many", count: 2 });
    expect(lookupEnv("SUPABASE_URL: a\n  SUPABASE_URL = 'b'\nSUPABASE_URL=\"c\"", "SUPABASE_URL")).toEqual({
      kind: "many",
      count: 3,
    });
  });
});

describe("readWorkerSupabaseUrl — a plain one-line .dev.vars and a bare origin (impl re-review F3/F4)", () => {
  const LOCAL_URL = "http://127.0.0.1:54321";

  it.each([
    ["plain", `SUPABASE_URL=${LOCAL_URL}`],
    ["double-quoted", `SUPABASE_URL="${LOCAL_URL}"`],
    ["single-quoted", `SUPABASE_URL='${LOCAL_URL}'`],
    ["export prefix", `export SUPABASE_URL=${LOCAL_URL}`],
    ["trailing slash and a comment", `SUPABASE_URL="${LOCAL_URL}/"   # the local stack`],
    [
      "among other keys and comments, CRLF",
      `# local\r\nSUPABASE_KEY=k\r\n\r\nSUPABASE_URL=${LOCAL_URL}\r\nX.Y-Z=s\r\n`,
    ],
    ["https and localhost", "SUPABASE_URL=https://localhost:8443"],
  ])("passes: %s", (_name, text) => {
    expect(readWorkerSupabaseUrl(text)).toMatchObject({ ok: true });
  });

  it("refuses the reviewer's double-quoted URL with a \\n escape, which dotenv decodes", () => {
    expect(readWorkerSupabaseUrl('SUPABASE_URL="http://localhost\\n.example.invalid:54321"\n')).toEqual({
      ok: false,
      reason: "bad_line",
      line: 1,
    });
  });

  it("refuses the reviewer's canonical-looking line inside another key's multiline quoted value", () => {
    const text = `NOTE="starts here\nSUPABASE_URL=${LOCAL_URL}\nends here"\nSUPABASE_URL=http://127.0.0.1:64321\n`;
    expect(readWorkerSupabaseUrl(text)).toEqual({ ok: false, reason: "bad_line", line: 1 });
  });

  it("refuses a non-ASCII character anywhere, even in another key", () => {
    expect(readWorkerSupabaseUrl(`NOTE=zażółć\nSUPABASE_URL=${LOCAL_URL}\n`)).toEqual({
      ok: false,
      reason: "not_plain_ascii",
    });
    expect(readWorkerSupabaseUrl(`SUPABASE_URL=${LOCAL_URL}\u00a0\n`)).toEqual({
      ok: false,
      reason: "not_plain_ascii",
    });
  });

  it("passes a backtick value that closes on its line, and refuses one that does not", () => {
    expect(readWorkerSupabaseUrl(`SUPABASE_URL=\`${LOCAL_URL}\`\n`)).toMatchObject({ ok: true });
    expect(readWorkerSupabaseUrl(`NOTE=\`a\nb\`\nSUPABASE_URL=${LOCAL_URL}\n`)).toEqual({
      ok: false,
      reason: "bad_line",
      line: 1,
    });
  });

  it.each([
    ["a path", `${LOCAL_URL}/rest/v1`],
    ["credentials", "http://user:pw@127.0.0.1:54321"],
    ["a query", `${LOCAL_URL}/?x=1`],
    ["no port", "http://127.0.0.1"],
    ["another scheme", "ftp://127.0.0.1:54321"],
    ["text after the value", `${LOCAL_URL} extra`],
  ])("refuses a SUPABASE_URL that is not a bare origin: %s", (_name, url) => {
    expect(readWorkerSupabaseUrl(`SUPABASE_URL=${url}\n`)).toEqual({ ok: false, reason: "not_origin" });
  });

  it.each([
    ["the reviewer's split-line duplicate", `SUPABASE_URL=${LOCAL_URL}\nSUPABASE_URL\n=http://127.0.0.1:64321\n`, 2],
    ["the key on one line and =value on the next", `SUPABASE_URL\n=${LOCAL_URL}\n`, 1],
    ["spaces around =", `SUPABASE_URL = ${LOCAL_URL}`, 1],
    ["the colon form", `SUPABASE_URL: ${LOCAL_URL}`, 1],
    ["unmatched quotes", `SUPABASE_URL="${LOCAL_URL}'`, 1],
    ["leading whitespace", `  SUPABASE_URL=${LOCAL_URL}`, 1],
    ["a backslash inside single quotes", `A='x\\y'\nSUPABASE_URL=${LOCAL_URL}`, 1],
  ])("refuses a line outside the grammar: %s", (_name, text, line) => {
    expect(readWorkerSupabaseUrl(text)).toEqual({ ok: false, reason: "bad_line", line });
  });

  it("refuses the token inside a comment", () => {
    const text = `# SUPABASE_URL=http://127.0.0.1:64321\nSUPABASE_URL=${LOCAL_URL}\n`;
    expect(readWorkerSupabaseUrl(text)).toEqual({ ok: false, reason: "repeated", count: 2 });
  });

  it("refuses the token inside another key's value", () => {
    const text = `SUPABASE_URL=${LOCAL_URL}\nNOTE="copy SUPABASE_URL from status"\n`;
    expect(readWorkerSupabaseUrl(text)).toEqual({ ok: false, reason: "repeated", count: 2 });
  });

  it("counts no other key: MY_SUPABASE_URL and SUPABASE_URL_2 are not SUPABASE_URL", () => {
    expect(readWorkerSupabaseUrl("MY_SUPABASE_URL=a\nSUPABASE_URL_2=b\n")).toEqual({
      ok: false,
      reason: "missing",
      count: 0,
    });
  });

  it("the preflight refuses a decoded-escape URL before reading the Vault, naming no value", async () => {
    const d = deps({ devVars: 'SUPABASE_URL="http://localhost\\n.example.invalid:54321"\n' });
    const error = await failure(d);
    expect(error.message).toMatch(/line 1 of \.dev\.vars is not blank, a # comment or a one-line \[export \]KEY=VALUE/);
    expect(error.message).not.toContain("example.invalid");
    expect(queryCalls(d.run)).toHaveLength(0);
  });

  it("the preflight refuses a URL with a path before reading the Vault, naming no value", async () => {
    const d = deps({ devVars: `SUPABASE_URL=${LOCAL_URL}/rest/v1\n` });
    const error = await failure(d);
    expect(error.message).toMatch(/is not a bare origin/);
    expect(error.message).not.toContain("rest/v1");
    expect(queryCalls(d.run)).toHaveLength(0);
  });
});
