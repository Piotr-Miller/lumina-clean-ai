import { afterEach, describe, expect, it, vi } from "vitest";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { chromaPostpassApplies, readActiveCloudPath, readCloudPathForPage } from "@/lib/services/cloud-path.service";

/**
 * Hermetic tests for the enhance page's active-path read (change
 * `gpt-image-26-sunburst-delivery`, Phase 4). A stub service-role client drives
 * each outcome; every failure must come back as `null`, never a throw, so the
 * page still renders with Cloud AI shown as unavailable.
 */

interface QueryResult {
  data: unknown;
  error: { message: string } | null;
}

/** A stub whose query chain records its filters and resolves to `result` (or throws `thrown`). */
function stubClient(result: QueryResult | { thrown: Error }) {
  const calls: { table?: string; columns?: string; filters: [string, unknown][] } = { filters: [] };
  const chain = {
    select(columns: string) {
      calls.columns = columns;
      return chain;
    },
    eq(column: string, value: unknown) {
      calls.filters.push([column, value]);
      return chain;
    },
    abortSignal() {
      return chain;
    },
    retry() {
      return chain;
    },
    maybeSingle() {
      if ("thrown" in result) return Promise.reject(result.thrown);
      return Promise.resolve(result);
    },
  };
  const client = {
    from(table: string) {
      calls.table = table;
      return chain;
    },
  } as unknown as SupabaseClient;
  return { client, calls };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("readActiveCloudPath", () => {
  it("returns the one active and enabled path, read from cloud_paths", async () => {
    const { client, calls } = stubClient({ data: { id: "sunburst", provider: "openai" }, error: null });
    await expect(readActiveCloudPath(client)).resolves.toEqual({ id: "sunburst", provider: "openai" });
    expect(calls.table).toBe("cloud_paths");
    expect(calls.columns).toBe("id, provider");
    expect(calls.filters).toEqual(
      expect.arrayContaining([
        ["is_active", true],
        ["enabled", true],
      ]),
    );
  });

  it("returns null and logs the consequence on zero rows", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { client } = stubClient({ data: null, error: null });
    await expect(readActiveCloudPath(client)).resolves.toBeNull();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("unavailable"));
  });

  it("returns null and logs the error on a query error", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { client } = stubClient({ data: null, error: { message: "permission denied for table cloud_paths" } });
    await expect(readActiveCloudPath(client)).resolves.toBeNull();
    expect(error).toHaveBeenCalledWith(expect.stringContaining("permission denied for table cloud_paths"));
  });

  it("returns null, never throws, when the client throws", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { client } = stubClient({ thrown: new Error("fetch failed") });
    await expect(readActiveCloudPath(client)).resolves.toBeNull();
    expect(error).toHaveBeenCalled();
  });

  it("aborts a stalled Supabase fetch and returns null without retrying", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    let aborted = false;
    const fetch = vi.fn<typeof globalThis.fetch>((_url, init) => {
      const signal = init?.signal;
      if (!signal) return Promise.reject(new DOMException("Missing lookup abort signal", "AbortError"));
      signal.throwIfAborted();
      return new Promise((_resolve, reject) => {
        signal.addEventListener(
          "abort",
          () => {
            aborted = true;
            reject(new DOMException("Active-path lookup timed out", "TimeoutError"));
          },
          { once: true },
        );
      });
    });
    const client = createClient("http://localhost:54321", "test-service-role-key", {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch },
    });

    await expect(readActiveCloudPath(client)).resolves.toBeNull();
    expect(aborted).toBe(true);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(error).toHaveBeenCalledWith(expect.stringContaining("unavailable"));
  });
});

type Outcome = QueryResult | { thrown: Error };

/**
 * A stub that answers per query: the active-path read (`cloud_paths` filtered
 * on `is_active`), the settings read (`cloud_settings`) and the test-path read
 * (`cloud_paths` filtered on `id`). Records which of them ran.
 */
function pageStub(outcomes: { active: Outcome; settings?: Outcome; testPath?: Outcome }) {
  const ran: string[] = [];
  const testPathIds: unknown[] = [];
  const client = {
    from(table: string) {
      const filters: [string, unknown][] = [];
      const chain = {
        select() {
          return chain;
        },
        eq(column: string, value: unknown) {
          filters.push([column, value]);
          return chain;
        },
        abortSignal() {
          return chain;
        },
        retry() {
          return chain;
        },
        maybeSingle() {
          let key: "active" | "settings" | "testPath";
          if (table === "cloud_settings") key = "settings";
          else if (filters.some(([c]) => c === "id")) {
            key = "testPath";
            testPathIds.push(filters.find(([c]) => c === "id")?.[1]);
          } else key = "active";
          ran.push(key);
          const outcome = outcomes[key];
          if (!outcome) return Promise.reject(new Error(`unexpected ${key} query`));
          if ("thrown" in outcome) return Promise.reject(outcome.thrown);
          return Promise.resolve(outcome);
        },
      };
      return chain;
    },
  } as unknown as SupabaseClient;
  return { client, ran, testPathIds };
}

const SUNBURST = { id: "sunburst", provider: "openai" };
const MAXIM = { id: "maxim", provider: "replicate-maxim" };

describe("readCloudPathForPage", () => {
  it("a non-admin gets the active path, and the settings are never read, even with a test path set", async () => {
    const { client, ran } = pageStub({
      active: { data: SUNBURST, error: null },
      settings: { data: { admin_test_path_id: "maxim" }, error: null },
      testPath: { data: MAXIM, error: null },
    });
    await expect(readCloudPathForPage(client, { isAdmin: false })).resolves.toEqual({
      shown: SUNBURST,
      publicPath: SUNBURST,
      isAdminTest: false,
    });
    expect(ran).toEqual(["active"]);
  });

  it("an admin with no test path set gets the active path and no notice", async () => {
    const { client, ran } = pageStub({
      active: { data: SUNBURST, error: null },
      settings: { data: { admin_test_path_id: null }, error: null },
    });
    await expect(readCloudPathForPage(client, { isAdmin: true })).resolves.toEqual({
      shown: SUNBURST,
      publicPath: SUNBURST,
      isAdminTest: false,
    });
    expect(ran).not.toContain("testPath");
  });

  it("an admin with a disabled test path gets it, with the public path kept for the landing copy", async () => {
    const { client, testPathIds } = pageStub({
      active: { data: SUNBURST, error: null },
      settings: { data: { admin_test_path_id: "maxim" }, error: null },
      // Read by id alone: the row is disabled and inactive, and must still come back.
      testPath: { data: MAXIM, error: null },
    });
    await expect(readCloudPathForPage(client, { isAdmin: true })).resolves.toEqual({
      shown: MAXIM,
      publicPath: SUNBURST,
      isAdminTest: true,
    });
    expect(testPathIds).toEqual(["maxim"]);
  });

  it("an admin whose test path is the active path sees no difference and no notice", async () => {
    const { client } = pageStub({
      active: { data: SUNBURST, error: null },
      settings: { data: { admin_test_path_id: "sunburst" }, error: null },
      testPath: { data: SUNBURST, error: null },
    });
    await expect(readCloudPathForPage(client, { isAdmin: true })).resolves.toEqual({
      shown: SUNBURST,
      publicPath: SUNBURST,
      isAdminTest: false,
    });
  });

  it("an admin's test path is shown even when no public path is active", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { client } = pageStub({
      active: { data: null, error: null },
      settings: { data: { admin_test_path_id: "maxim" }, error: null },
      testPath: { data: MAXIM, error: null },
    });
    await expect(readCloudPathForPage(client, { isAdmin: true })).resolves.toEqual({
      shown: MAXIM,
      publicPath: null,
      isAdminTest: true,
    });
  });

  it.each<[string, { settings: Outcome; testPath?: Outcome }, RegExp]>([
    ["a settings query error", { settings: { data: null, error: { message: "settings boom" } } }, /settings boom/],
    ["a thrown settings read", { settings: { thrown: new Error("fetch failed") } }, /threw/],
    [
      "a test-path query error",
      {
        settings: { data: { admin_test_path_id: "maxim" }, error: null },
        testPath: { data: null, error: { message: "path boom" } },
      },
      /path boom/,
    ],
    [
      "a test path with no row",
      { settings: { data: { admin_test_path_id: "maxim" }, error: null }, testPath: { data: null, error: null } },
      /no cloud_paths row/,
    ],
  ])(
    "an admin whose test-path read fails (%s) falls back to the active path, logs it, and gets no notice",
    async (_label, outcomes, logged) => {
      const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
      const { client } = pageStub({ active: { data: SUNBURST, error: null }, ...outcomes });
      await expect(readCloudPathForPage(client, { isAdmin: true })).resolves.toEqual({
        shown: SUNBURST,
        publicPath: SUNBURST,
        isAdminTest: false,
      });
      const loggedText = error.mock.calls.flat().map(String).join(" ");
      expect(loggedText).toMatch(logged);
      // The log names the consequence, not just the fault.
      expect(loggedText).toContain("public active path");
    },
  );
});

describe("chromaPostpassApplies", () => {
  const BREAD = { id: "bread", provider: "replicate" };

  it("follows the path the island is shown, not the public one, so a maintainer's test path gets its own behaviour", () => {
    // Public Bread, maintainer on the MAXIM test path: Bread's post-pass must not touch a MAXIM result.
    expect(chromaPostpassApplies(true, { shown: MAXIM, publicPath: BREAD, isAdminTest: true })).toBe(false);
    // Public Sunburst, maintainer on the Bread test path: the Bread result gets the pass, as the public would on Bread.
    expect(chromaPostpassApplies(true, { shown: BREAD, publicPath: SUNBURST, isAdminTest: true })).toBe(true);
  });

  it("is on only for Bread with the flag on, and off when Cloud AI is unavailable", () => {
    expect(chromaPostpassApplies(true, { shown: BREAD, publicPath: BREAD, isAdminTest: false })).toBe(true);
    expect(chromaPostpassApplies(false, { shown: BREAD, publicPath: BREAD, isAdminTest: false })).toBe(false);
    expect(chromaPostpassApplies(true, { shown: SUNBURST, publicPath: SUNBURST, isAdminTest: false })).toBe(false);
    expect(chromaPostpassApplies(true, { shown: null, publicPath: null, isAdminTest: false })).toBe(false);
  });
});
