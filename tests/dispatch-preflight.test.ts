import { describe, expect, it, vi } from "vitest";
import { assertDispatchInert } from "./e2e/helpers/dispatch-preflight";
import type { CliRunner } from "./e2e/helpers/supabase-cli";

/**
 * Pins the cloud specs' dispatch preflight (tests/e2e/helpers/dispatch-preflight.ts)
 * with an injected CLI runner and URL, so neither a database nor a browser is needed
 * (change `cloud-e2e-teardown-guards`, Phase 2). The rule it protects: a cloud spec
 * never submits a job on a stack whose Vault could dispatch it to a paid provider,
 * and a stack it cannot verify counts as unsafe, never as safe.
 */
const LOCAL = "http://127.0.0.1:54321";
const CALLER = "some-cloud.spec.ts";

function runnerPrinting(stdout: string) {
  return vi.fn<CliRunner>(() => Promise.resolve({ stdout }));
}

function bareArray(names: string[]): string {
  return `Connecting to local database...\n${JSON.stringify(names.map((name) => ({ name })))}`;
}

describe("assertDispatchInert", () => {
  it("passes when the Vault names neither dispatch secret, reading names only", async () => {
    const run = runnerPrinting(bareArray([]));
    await expect(assertDispatchInert(CALLER, { run, supabaseUrl: LOCAL })).resolves.toBeUndefined();
    expect(run).toHaveBeenCalledTimes(1);
    const sql = run.mock.calls[0][0].at(-1) ?? "";
    expect(sql).toMatch(/from vault\.secrets/);
    expect(sql).toMatch(/^select name from /);
    expect(sql).not.toMatch(/decrypted_secret/);
    expect(run.mock.calls[0][0].slice(0, 5)).toEqual(["db", "query", "--local", "-o", "json"]);
  });

  it.each(["edge_function_url", "db_webhook_secret"])("fails when only %s is present, and names it", async (name) => {
    const other = name === "edge_function_url" ? "db_webhook_secret" : "edge_function_url";
    const error = await assertDispatchInert(CALLER, {
      run: runnerPrinting(bareArray([name])),
      supabaseUrl: LOCAL,
    }).catch((e: unknown) => e as Error);
    expect(error).toBeInstanceOf(Error);
    expect(error?.message).toContain(CALLER);
    expect(error?.message).toContain(`holds "${name}".`);
    expect(error?.message).not.toContain(`holds "${other}"`);
    expect(error?.message).toMatch(/paid provider/);
    expect(error?.message).toMatch(/neither edge_function_url nor db_webhook_secret/);
  });

  it("fails when both are present, and names both", async () => {
    await expect(
      assertDispatchInert(CALLER, {
        run: runnerPrinting(bareArray(["db_webhook_secret", "edge_function_url"])),
        supabaseUrl: LOCAL,
      }),
    ).rejects.toThrow(/holds "edge_function_url" and "db_webhook_secret"/);
  });

  it("parses the { rows } wrapper the CLI prints when it detects an agent", async () => {
    const wrapped = (names: string[]) =>
      `Connecting to local database...\n${JSON.stringify({ boundary: "b", rows: names.map((name) => ({ name })), warning: "w" })}`;
    await expect(
      assertDispatchInert(CALLER, { run: runnerPrinting(wrapped([])), supabaseUrl: LOCAL }),
    ).resolves.toBeUndefined();
    await expect(
      assertDispatchInert(CALLER, { run: runnerPrinting(wrapped(["edge_function_url"])), supabaseUrl: LOCAL }),
    ).rejects.toThrow(/holds "edge_function_url"/);
  });

  it("fails, never passes, when the CLI fails", async () => {
    const run = vi.fn<CliRunner>(() =>
      Promise.reject(Object.assign(new Error("exit 1"), { stderr: "failed to connect to postgres" })),
    );
    await expect(assertDispatchInert(CALLER, { run, supabaseUrl: LOCAL })).rejects.toThrow(
      /Supabase CLI failed.*failed to connect to postgres/,
    );
  });

  it("fails, never passes, when the output carries no JSON", async () => {
    await expect(
      assertDispatchInert(CALLER, { run: runnerPrinting("Connecting to local database...\n"), supabaseUrl: LOCAL }),
    ).rejects.toThrow(/no JSON/);
  });

  it("fails on a JSON object that is not the { rows } wrapper", async () => {
    await expect(
      assertDispatchInert(CALLER, { run: runnerPrinting('{"boundary":"b"}'), supabaseUrl: LOCAL }),
    ).rejects.toThrow(/neither a row array nor \{ rows \}/);
  });

  it("refuses a remote URL without running the CLI, even with E2E_ALLOW_REMOTE_SUPABASE=1", async () => {
    vi.stubEnv("E2E_ALLOW_REMOTE_SUPABASE", "1");
    try {
      const run = runnerPrinting(bareArray([]));
      await expect(assertDispatchInert(CALLER, { run, supabaseUrl: "https://abcdefgh.supabase.co" })).rejects.toThrow(
        /refuses SUPABASE_URL host "abcdefgh\.supabase\.co"/,
      );
      expect(run).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("refuses a missing SUPABASE_URL without running the CLI", async () => {
    const run = runnerPrinting(bareArray([]));
    await expect(assertDispatchInert(CALLER, { run, supabaseUrl: undefined })).rejects.toThrow(
      /SUPABASE_URL is missing/,
    );
    expect(run).not.toHaveBeenCalled();
  });
});
