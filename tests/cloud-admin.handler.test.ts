import { afterEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { parseAdminIds } from "@/lib/admin-access";
import { parseAdminCap } from "@/lib/cloud-admin-caps";
import {
  CloudAdminReadError,
  loadCloudAdminState,
  resolveEnvOverride,
  updateCloudPathResponse,
  updateCloudSettingsResponse,
  type CloudAdminWriteInput,
} from "@/lib/services/cloud-admin.handler";
import type { CloudAdminState } from "@/types";

/**
 * Hermetic tests for the owner admin panel's env-free core (change
 * `cloud-ai-paths-admin`). A stub service-role client records every write and
 * drives each read's outcome. The database side — that a write really changes
 * admission, the locked path RPC, exact usage totals — is proven against live
 * Supabase in tests/jobs.rls.test.ts.
 */

const ADMIN_ID = "0b6a3f5e-1c2d-4e5f-8a9b-0c1d2e3f4a5b";
const OTHER_ID = "9f8e7d6c-5b4a-4392-8170-6f5e4d3c2b1a";
const admins = parseAdminIds(ADMIN_ID);

const SETTINGS_ROW = {
  revision: 3,
  paused: true,
  global_daily_cap: 3,
  global_monthly_cap: 90,
  global_daily_budget_usd: null,
  global_monthly_budget_usd: "5.0000",
  admin_test_path_id: null,
  updated_at: "2026-12-01T00:00:00Z",
  updated_by: null,
};
const BREAD_ROW = {
  revision: 5,
  id: "bread",
  label: "Bread",
  provider: "replicate",
  enabled: true,
  is_active: true,
  daily_cap: null,
  monthly_cap: null,
  daily_budget_usd: null,
  monthly_budget_usd: null,
  est_cost_usd: "0.0011",
  updated_at: "2026-12-01T00:00:00Z",
  updated_by: null,
};
const USAGE = {
  as_of: "2026-12-03T10:00:00Z",
  day_start: "2026-12-03T00:00:00Z",
  month_start: "2026-12-01T00:00:00Z",
  global: { day: { jobs: 2, usd: "0.0022" }, month: { jobs: 7, usd: "0.0077" } },
  paths: { bread: { day: { jobs: 2, usd: "0.0022" }, month: { jobs: 7, usd: "0.0077" } } },
};

interface Result {
  data: unknown;
  error: { message: string; code?: string } | null;
}

interface StubOptions {
  settings?: Result;
  paths?: Result;
  usage?: Result;
  settingsUpdate?: Result;
  pathRpc?: Result;
}

/** A stub admin client: one thenable query builder per `from()`, recording what was written. */
function makeAdmin(opts: StubOptions = {}) {
  const updates: { table: string; patch: Record<string, unknown> }[] = [];
  const selects: { table: string; columns: string }[] = [];
  const rpcCalls: { name: string; args: Record<string, unknown> | undefined }[] = [];

  const from = vi.fn((table: string) => {
    let result: Result =
      table === "cloud_settings"
        ? (opts.settings ?? { data: SETTINGS_ROW, error: null })
        : (opts.paths ?? { data: [BREAD_ROW], error: null });
    const builder = {
      select: (columns: string) => {
        selects.push({ table, columns });
        return builder;
      },
      eq: () => builder,
      order: () => builder,
      maybeSingle: () => builder,
      update: (patch: Record<string, unknown>) => {
        updates.push({ table, patch });
        result = opts.settingsUpdate ?? { data: [{ id: true }], error: null };
        return builder;
      },
      then: (resolve: (r: Result) => unknown, reject?: (e: unknown) => unknown) =>
        Promise.resolve(result).then(resolve, reject),
    };
    return builder;
  });

  const rpc = vi.fn((name: string, args?: Record<string, unknown>) => {
    rpcCalls.push({ name, args });
    if (name === "read_cloud_usage") return Promise.resolve(opts.usage ?? { data: USAGE, error: null });
    if (name === "update_cloud_path") return Promise.resolve(opts.pathRpc ?? { data: "updated", error: null });
    return Promise.resolve({ data: null, error: { message: `unexpected rpc ${name}` } });
  });

  return { client: { from, rpc } as unknown as SupabaseClient, updates, selects, rpcCalls, from, rpc };
}

const VALID_SETTINGS = {
  expected_revision: SETTINGS_ROW.revision,
  paused: false,
  global_daily_cap: 100,
  global_monthly_cap: 1000,
  global_daily_budget_usd: "1.5",
  global_monthly_budget_usd: null,
  admin_test_path_id: null,
};
const VALID_PATH = {
  expected_revision: BREAD_ROW.revision,
  id: "bread",
  enabled: true,
  activate: false,
  daily_cap: 10,
  monthly_cap: null,
  daily_budget_usd: "0.0500",
  monthly_budget_usd: null,
  est_cost_usd: "0.0011",
};

function putRequest(body: unknown, contentType = "application/json"): Request {
  return new Request("https://example.test/api/admin/x", {
    method: "PUT",
    headers: { "Content-Type": contentType },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

function input(admin: SupabaseClient, request: Request, user: { id: string } | null = { id: ADMIN_ID }) {
  return { user, admins, request, admin, envCap: undefined } satisfies CloudAdminWriteInput;
}

async function errorOf(res: Response): Promise<{ code: string; message: string }> {
  const body = (await res.json()) as { error: { code: string; message: string }; status?: unknown };
  expect(body).not.toHaveProperty("status");
  return body.error;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("admin panel cap input", () => {
  it.each(["1,000", "Infinity", "8e999", "0x10", "0.5", "-1", "1000001"])("rejects nonblank %s", (text) => {
    expect(parseAdminCap(text)).toBeUndefined();
  });

  it("distinguishes an empty cap from zero and accepts the upper bound", () => {
    expect(parseAdminCap(" ")).toBeNull();
    expect(parseAdminCap(" 0 ")).toBe(0);
    expect(parseAdminCap("1000000")).toBe(1_000_000);
  });
});

describe("resolveEnvOverride", () => {
  it("unset → the database cap alone", () => {
    expect(resolveEnvOverride(undefined, 100)).toEqual({
      mode: "unset",
      configured: null,
      effective_daily_cap: 100,
      source: "database",
    });
  });

  it("a positive env below the DB cap is the effective cap, and says so", () => {
    expect(resolveEnvOverride(2, 100)).toEqual({
      mode: "ceiling",
      configured: 2,
      effective_daily_cap: 2,
      source: "env",
    });
  });

  it("a positive env at or above the DB cap leaves the DB cap in force", () => {
    expect(resolveEnvOverride(100, 100).source).toBe("database");
    expect(resolveEnvOverride(500, 100)).toMatchObject({ effective_daily_cap: 100, source: "database" });
  });

  it("env 0 is a pause, whatever the DB cap", () => {
    expect(resolveEnvOverride(0, 100)).toEqual({
      mode: "paused",
      configured: 0,
      effective_daily_cap: 0,
      source: "env",
    });
  });
});

describe("loadCloudAdminState", () => {
  it("combines settings, paths, usage and the env override", async () => {
    const { client } = makeAdmin();
    const state = await loadCloudAdminState(client, 2);
    expect(state.settings).toEqual(SETTINGS_ROW);
    expect(state.paths).toEqual([BREAD_ROW]);
    expect(state.usage).toEqual(USAGE);
    expect(state.env).toEqual({ mode: "ceiling", configured: 2, effective_daily_cap: 2, source: "env" });
  });

  it("projects each path's provider, which the panel shows read-only", async () => {
    const { client, selects } = makeAdmin();
    const state = await loadCloudAdminState(client, undefined);
    const pathSelect = selects.find((s) => s.table === "cloud_paths");
    expect(pathSelect?.columns.split(",").map((c) => c.trim())).toContain("provider");
    expect(state.paths[0].provider).toBe("replicate");
  });

  it("projects the admin test path setting, which the panel's select edits", async () => {
    const { client, selects } = makeAdmin();
    const state = await loadCloudAdminState(client, undefined);
    const settingsSelect = selects.find((s) => s.table === "cloud_settings");
    expect(settingsSelect?.columns.split(",").map((c) => c.trim())).toContain("admin_test_path_id");
    expect(state.settings.admin_test_path_id).toBeNull();
  });

  it("a failed usage query is an error, never zero usage", async () => {
    const { client } = makeAdmin({ usage: { data: null, error: { message: "permission denied" } } });
    await expect(loadCloudAdminState(client, undefined)).rejects.toThrow(CloudAdminReadError);
    await expect(loadCloudAdminState(client, undefined)).rejects.toThrow(/read_cloud_usage failed: permission denied/);
  });

  it("missing usage data is an error too", async () => {
    const { client } = makeAdmin({ usage: { data: null, error: null } });
    await expect(loadCloudAdminState(client, undefined)).rejects.toThrow(/no usable data/);
  });

  it("an absent settings row is a configuration fault, not an unrestricted policy", async () => {
    const { client } = makeAdmin({ settings: { data: null, error: null } });
    await expect(loadCloudAdminState(client, undefined)).rejects.toThrow(/cloud_settings row is missing/);
  });

  it("a failed settings or paths read is an error", async () => {
    await expect(
      loadCloudAdminState(makeAdmin({ settings: { data: null, error: { message: "boom" } } }).client, undefined),
    ).rejects.toThrow(/reading cloud_settings failed: boom/);
    await expect(
      loadCloudAdminState(makeAdmin({ paths: { data: null, error: { message: "boom" } } }).client, undefined),
    ).rejects.toThrow(/reading cloud_paths failed: boom/);
  });
});

it.each([
  { route: "cloud-settings", respond: updateCloudSettingsResponse },
  { route: "cloud-paths", respond: updateCloudPathResponse },
])("returns a readable 400 for malformed JSON at $route before policy I/O", async ({ respond }) => {
  const stub = makeAdmin();
  const res = await respond(input(stub.client, putRequest("{nope")));

  expect(res.status).toBe(400);
  expect(await errorOf(res)).toEqual({ code: "invalid_body", message: "Request body must be valid JSON." });
  expect(stub.from).not.toHaveBeenCalled();
  expect(stub.rpc).not.toHaveBeenCalled();
});

describe("PUT /api/admin/cloud-settings core", () => {
  it("answers 404 to a signed-in non-admin and to an anonymous caller, touching nothing", async () => {
    for (const user of [{ id: OTHER_ID }, null]) {
      const stub = makeAdmin();
      const res = await updateCloudSettingsResponse(input(stub.client, putRequest(VALID_SETTINGS), user));
      expect(res.status).toBe(404);
      expect((await errorOf(res)).code).toBe("not_found");
      expect(stub.from).not.toHaveBeenCalled();
      expect(stub.rpc).not.toHaveBeenCalled();
    }
  });

  it("answers 415 to anything but application/json (a cross-site form post cannot send it)", async () => {
    for (const type of ["application/x-www-form-urlencoded", "text/plain", "multipart/form-data"]) {
      const stub = makeAdmin();
      const res = await updateCloudSettingsResponse(input(stub.client, putRequest(VALID_SETTINGS, type)));
      expect(res.status).toBe(415);
      expect((await errorOf(res)).code).toBe("unsupported_media_type");
      expect(stub.updates).toEqual([]);
    }
  });

  it("accepts application/json with a charset parameter", async () => {
    const stub = makeAdmin();
    const res = await updateCloudSettingsResponse(
      input(stub.client, putRequest(VALID_SETTINGS, "application/json; charset=utf-8")),
    );
    expect(res.status).toBe(200);
  });

  it("writes the whole form in one update, with updated_by from the session, and answers the fresh state", async () => {
    const stub = makeAdmin();
    const res = await updateCloudSettingsResponse(input(stub.client, putRequest(VALID_SETTINGS)));
    expect(res.status).toBe(200);
    expect(stub.updates).toEqual([
      {
        table: "cloud_settings",
        patch: {
          paused: false,
          global_daily_cap: 100,
          global_monthly_cap: 1000,
          global_daily_budget_usd: "1.5",
          global_monthly_budget_usd: null,
          admin_test_path_id: null,
          updated_by: ADMIN_ID,
        },
      },
    ]);
    const state = (await res.json()) as CloudAdminState;
    expect(state.settings).toEqual(SETTINGS_ROW);
    expect(state.usage).toEqual(USAGE);
  });

  it("refuses updated_by (or any unknown field) in the body", async () => {
    const stub = makeAdmin();
    const res = await updateCloudSettingsResponse(
      input(stub.client, putRequest({ ...VALID_SETTINGS, updated_by: OTHER_ID })),
    );
    expect(res.status).toBe(400);
    expect(stub.updates).toEqual([]);
  });

  it.each([
    ["a cap above 1,000,000", { global_daily_cap: 1_000_001 }],
    ["a negative cap", { global_monthly_cap: -1 }],
    ["a fractional cap", { global_daily_cap: 1.5 }],
    ["a null required cap", { global_daily_cap: null }],
    ["a budget with 5 decimal places", { global_daily_budget_usd: "0.00001" }],
    ["a negative budget", { global_daily_budget_usd: "-1" }],
    ["a budget above 10,000 USD", { global_monthly_budget_usd: "10000.0001" }],
    ["a budget sent as a number", { global_daily_budget_usd: 1.5 }],
    ["a budget in exponent form", { global_daily_budget_usd: "1e3" }],
    ["NaN as a budget", { global_daily_budget_usd: "NaN" }],
    ["a missing field", { paused: undefined }],
    ["a missing admin test path (null means none; omitting it is not)", { admin_test_path_id: undefined }],
    ["an admin test path id with capitals", { admin_test_path_id: "MAXIM" }],
    ["an admin test path id with a space", { admin_test_path_id: "max im" }],
    ["an empty admin test path id", { admin_test_path_id: "" }],
    ["an admin test path id over 32 characters", { admin_test_path_id: "a".repeat(33) }],
    ["an admin test path id sent as a number", { admin_test_path_id: 1 }],
    ["a missing revision", { expected_revision: undefined }],
  ])("refuses %s with a readable 400", async (_label, patch) => {
    const stub = makeAdmin();
    const res = await updateCloudSettingsResponse(input(stub.client, putRequest({ ...VALID_SETTINGS, ...patch })));
    expect(res.status).toBe(400);
    const error = await errorOf(res);
    expect(error.code).toBe("invalid_body");
    expect(error.message).toMatch(/^Invalid \w+/);
    expect(stub.updates).toEqual([]);
  });

  it("accepts the bounds themselves: caps 0 and 1,000,000, budgets 0 and 10000.0000", async () => {
    const stub = makeAdmin();
    const res = await updateCloudSettingsResponse(
      input(
        stub.client,
        putRequest({
          ...VALID_SETTINGS,
          global_daily_cap: 0,
          global_monthly_cap: 1_000_000,
          global_daily_budget_usd: "0",
          global_monthly_budget_usd: "10000.0000",
        }),
      ),
    );
    expect(res.status).toBe(200);
  });

  it("writes an admin test path id, disabled path or not, and null to clear it", async () => {
    for (const admin_test_path_id of ["maxim", "a".repeat(32), null]) {
      const stub = makeAdmin();
      const res = await updateCloudSettingsResponse(
        input(stub.client, putRequest({ ...VALID_SETTINGS, admin_test_path_id })),
      );
      expect(res.status, String(admin_test_path_id)).toBe(200);
      expect(stub.updates[0].patch).toMatchObject({ admin_test_path_id });
    }
  });

  it("maps a foreign-key violation (a path id with no row) to 400 unknown_path, not 500", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const stub = makeAdmin({
      settingsUpdate: {
        data: null,
        error: { code: "23503", message: 'insert or update on table "cloud_settings" violates foreign key constraint' },
      },
    });
    const res = await updateCloudSettingsResponse(
      input(stub.client, putRequest({ ...VALID_SETTINGS, admin_test_path_id: "no-such-path" })),
    );
    expect(res.status).toBe(400);
    expect(await errorOf(res)).toEqual({ code: "unknown_path", message: "There is no Cloud AI path with that id." });
    // An expected rejection: no server-error log, and no success read-back.
    expect(error).not.toHaveBeenCalled();
    expect(stub.rpc).not.toHaveBeenCalled();
  });

  it("still answers 500 for any other database error on the settings update", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const stub = makeAdmin({ settingsUpdate: { data: null, error: { code: "23514", message: "check violated" } } });
    const res = await updateCloudSettingsResponse(input(stub.client, putRequest(VALID_SETTINGS)));
    expect(res.status).toBe(500);
    expect((await errorOf(res)).code).toBe("internal_error");
  });

  it("reports a missing settings row as a configuration fault, not a success", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const stub = makeAdmin({
      settings: { data: null, error: null },
      settingsUpdate: { data: [], error: null },
    });
    const res = await updateCloudSettingsResponse(input(stub.client, putRequest(VALID_SETTINGS)));
    expect(res.status).toBe(500);
    expect((await errorOf(res)).code).toBe("settings_missing");
  });

  it("reports a conflict when the settings row exists but the update matched no revision", async () => {
    const stub = makeAdmin({ settingsUpdate: { data: [], error: null } });
    const res = await updateCloudSettingsResponse(input(stub.client, putRequest(VALID_SETTINGS)));
    expect(res.status).toBe(409);
    const error = await errorOf(res);
    expect(error.code).toBe("stale_policy");
    expect(error.message).toMatch(/reload/i);
  });

  it("returns a readable 500 when the settings update fails and skips the success read-back", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const stub = makeAdmin({ settingsUpdate: { data: null, error: { message: "write failed" } } });
    const res = await updateCloudSettingsResponse(input(stub.client, putRequest(VALID_SETTINGS)));
    expect(res.status).toBe(500);
    expect(await errorOf(res)).toEqual({ code: "internal_error", message: "Could not save the global settings." });
    expect(stub.from).toHaveBeenCalledTimes(1);
    expect(stub.rpc).not.toHaveBeenCalled();
  });

  it("says the save landed when only the read-back fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const stub = makeAdmin({ usage: { data: null, error: { message: "down" } } });
    const res = await updateCloudSettingsResponse(input(stub.client, putRequest(VALID_SETTINGS)));
    expect(res.status).toBe(500);
    const error = await errorOf(res);
    expect(error.code).toBe("state_unavailable");
    expect(error.message).toMatch(/^Saved/);
  });
});

describe("PUT /api/admin/cloud-paths core", () => {
  it("answers 404 to a non-admin without calling the RPC", async () => {
    const stub = makeAdmin();
    const res = await updateCloudPathResponse(input(stub.client, putRequest(VALID_PATH), { id: OTHER_ID }));
    expect(res.status).toBe(404);
    expect(stub.rpc).not.toHaveBeenCalled();
  });

  it("answers 415 to a non-JSON content type", async () => {
    const res = await updateCloudPathResponse(input(makeAdmin().client, putRequest(VALID_PATH, "text/plain")));
    expect(res.status).toBe(415);
  });

  it("forwards the full form to update_cloud_path with p_admin from the session", async () => {
    const stub = makeAdmin();
    const res = await updateCloudPathResponse(input(stub.client, putRequest(VALID_PATH)));
    expect(res.status).toBe(200);
    expect(stub.rpcCalls[0]).toEqual({
      name: "update_cloud_path",
      args: {
        p_path_id: "bread",
        p_admin: ADMIN_ID,
        p_enabled: true,
        p_activate: false,
        p_daily_cap: 10,
        p_monthly_cap: null,
        p_daily_budget_usd: "0.0500",
        p_monthly_budget_usd: null,
        p_est_cost_usd: "0.0011",
        p_expected_revision: BREAD_ROW.revision,
      },
    });
  });

  it.each([
    ["a null estimate", { est_cost_usd: null }],
    ["an invalid path id", { id: "Bread!" }],
    ["a missing activation intent", { activate: undefined }],
    ["a per-path cap above 1,000,000", { daily_cap: 1_000_001 }],
    ["an updated_by field", { updated_by: OTHER_ID }],
    ["a missing revision", { expected_revision: undefined }],
  ])("refuses %s with a 400 and no RPC call", async (_label, patch) => {
    const stub = makeAdmin();
    const res = await updateCloudPathResponse(input(stub.client, putRequest({ ...VALID_PATH, ...patch })));
    expect(res.status).toBe(400);
    expect(stub.rpc).not.toHaveBeenCalled();
  });

  it.each([
    ["unknown_path", /no Cloud AI path/],
    ["disabled_path", /must be enabled/],
    ["active_path_must_stay_enabled", /pause in the global settings/],
  ])("maps the %s rejection to a readable 400 with that code", async (outcome, message) => {
    const stub = makeAdmin({ pathRpc: { data: outcome, error: null } });
    const res = await updateCloudPathResponse(input(stub.client, putRequest(VALID_PATH)));
    expect(res.status).toBe(400);
    const error = await errorOf(res);
    expect(error.code).toBe(outcome);
    expect(error.message).toMatch(message);
    // A rejection does not re-read state.
    expect(stub.rpcCalls.map((c) => c.name)).toEqual(["update_cloud_path"]);
  });

  it("reports a path revision conflict without re-reading state", async () => {
    const stub = makeAdmin({ pathRpc: { data: "stale_policy", error: null } });
    const res = await updateCloudPathResponse(input(stub.client, putRequest(VALID_PATH)));
    expect(res.status).toBe(409);
    const error = await errorOf(res);
    expect(error.code).toBe("stale_policy");
    expect(error.message).toMatch(/reload/i);
    expect(stub.rpcCalls.map((c) => c.name)).toEqual(["update_cloud_path"]);
  });

  it.each([
    ["an unknown string", { data: "toString", error: null }],
    ["a non-string outcome", { data: true, error: null }],
    ["an RPC error", { data: null, error: { message: "boom" } }],
  ])("answers 500 for %s", async (_label, pathRpc) => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const res = await updateCloudPathResponse(input(makeAdmin({ pathRpc }).client, putRequest(VALID_PATH)));
    expect(res.status).toBe(500);
    expect((await errorOf(res)).code).toBe("internal_error");
  });
});
