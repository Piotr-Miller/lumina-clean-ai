import { afterEach, describe, expect, it, vi } from "vitest";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { readActiveCloudPath } from "@/lib/services/cloud-path.service";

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
