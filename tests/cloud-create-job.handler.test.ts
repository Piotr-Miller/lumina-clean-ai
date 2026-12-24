import { afterEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { parseAdminIds } from "@/lib/admin-access";
import { STRINGS } from "@/lib/enhance-strings";
import { createCloudJobResponse } from "@/lib/services/cloud-create-job.handler";
import { setObservabilityWarnCapture } from "@/lib/services/photo-job.service";

/** Parsed response body: either the error envelope or the success payload (plus a guard against a leaked `status`). */
type ResponseBody = Partial<{
  error: { code: string; message: string };
  jobId: string;
  uploadUrl: string;
  uploadToken: string;
  sourcePath: string;
  status: unknown;
}>;

async function readBody(res: Response): Promise<ResponseBody> {
  return (await res.json()) as ResponseBody;
}

/**
 * Hermetic route-boundary tests for Cloud AI admission (PRD FR-014, change
 * `cloud-ai-paths-admin`).
 *
 * Since that change the database function `admit_cloud_job` is the ONLY
 * admission gate: it checks the DB pause, the active path, and every job cap and
 * USD budget, and returns a text reason. Its levels and windows are proven
 * against live Supabase in tests/jobs.rls.test.ts. What is pinned HERE is the
 * route wiring: every reason maps to the right status + body, the env pause
 * (`CLOUD_DAILY_CAP=0`) answers before any database work, the raw env override
 * reaches the database normalized (unset → int4 maximum), and an unknown reason
 * is a 500, never a rejection the user is told to wait out.
 *
 * A stub admin client drives the RPC outcome and spies on the side-effects,
 * without `astro:env/server` (Lesson #4) and without real infra.
 */

const VALID_BODY = { fileExtension: "jpg", mimeType: "image/jpeg", pathId: "bread" } as const;
const STALE_PAGE_MESSAGE = "This page is out of date. Reload it and try again.";
const CAP_MESSAGE = "The daily Cloud AI limit has been reached. Please try again tomorrow.";
const MONTHLY_MESSAGE = "The monthly Cloud AI limit has been reached. Please use the Local engine until next month.";
const PAUSED_MESSAGE =
  "Cloud AI is temporarily unavailable due to maintenance. Please use the Local engine in the meantime.";
const INT4_MAX = 2147483647;

function jsonRequest(body: unknown): Request {
  return new Request("https://example.test/api/enhance/cloud/create-job", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

/**
 * Build a stub admin client.
 *
 * `from(table)` returns one chainable, thenable query builder: the owner sweep
 * destructures `{ data }` (empty → no-op). No other table read happens on this
 * route any more — the JS cap count was removed.
 *
 * `rpc` is the admission seam: `outcome` is what `admit_cloud_job` returns
 * (default `"admitted"`). `storage.from().createSignedUploadUrl` is a spy so the
 * "no work before the pause" assertions can see it.
 */
function makeStubAdmin(opts: { outcome?: unknown } = {}) {
  const rpc = vi.fn().mockResolvedValue({ data: "outcome" in opts ? opts.outcome : "admitted", error: null });
  const createSignedUploadUrl = vi
    .fn()
    .mockResolvedValue({ data: { signedUrl: "https://signed.test/upload", token: "tok-123" }, error: null });

  const resolved = { data: [] as unknown[], error: null };
  const builder: Record<string, unknown> = {};
  for (const method of ["select", "eq", "in", "lt", "gte", "or", "order", "limit"]) {
    builder[method] = vi.fn(() => builder);
  }
  // Thenable: `await admin.from(...).select(...)...` resolves to `resolved`.
  builder.then = (onFulfilled: (v: typeof resolved) => unknown, onRejected?: (e: unknown) => unknown) =>
    Promise.resolve(resolved).then(onFulfilled, onRejected);

  const admin = {
    from: vi.fn(() => builder),
    rpc,
    storage: { from: vi.fn(() => ({ createSignedUploadUrl })) },
  };

  return { admin: admin as unknown as SupabaseClient, from: admin.from, rpc, createSignedUploadUrl };
}

const USER = { id: "11111111-1111-1111-1111-111111111111" };
const OTHER_ADMIN = "22222222-2222-2222-2222-222222222222";
/** `ADMIN_USER_IDS` unset: nobody is a maintainer. */
const NO_ADMINS = parseAdminIds(undefined);
/** USER is on the allowlist (alongside another maintainer). */
const USER_IS_ADMIN = parseAdminIds(`${OTHER_ADMIN}, ${USER.id.toUpperCase()}`);
/** A configured allowlist that does not include USER. */
const USER_NOT_ADMIN = parseAdminIds(OTHER_ADMIN);

describe("createCloudJobResponse — every admission reason maps to its response", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const CASES = [
    { outcome: "paused", status: 503, code: "cloud_paused", message: PAUSED_MESSAGE },
    { outcome: "no_path", status: 503, code: "cloud_paused", message: PAUSED_MESSAGE },
    { outcome: "daily_cap", status: 429, code: "daily_cap_reached", message: CAP_MESSAGE },
    { outcome: "daily_budget", status: 429, code: "daily_cap_reached", message: CAP_MESSAGE },
    { outcome: "monthly_cap", status: 429, code: "monthly_cap_reached", message: MONTHLY_MESSAGE },
    { outcome: "monthly_budget", status: 429, code: "monthly_cap_reached", message: MONTHLY_MESSAGE },
  ] as const;

  for (const c of CASES) {
    it(`maps ${c.outcome} to ${c.status} ${c.code} with the exact body`, async () => {
      vi.spyOn(console, "warn").mockImplementation(() => undefined);
      const { admin, rpc } = makeStubAdmin({ outcome: c.outcome });

      const res = await createCloudJobResponse({
        user: USER,
        request: jsonRequest(VALID_BODY),
        admin,
        envCap: 3,
        admins: NO_ADMINS,
      });

      expect(res.status).toBe(c.status);
      const body = await readBody(res);
      expect(body).toEqual({ error: { code: c.code, message: c.message } });
      // CLAUDE.md envelope: no `status` field leaks into the body.
      expect("status" in body).toBe(false);
      // The database decided it: the route asked exactly once.
      expect(rpc).toHaveBeenCalledTimes(1);
    });
  }

  it("keeps the daily_cap_reached body byte-identical to the pre-change contract", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { admin } = makeStubAdmin({ outcome: "daily_cap" });

    const res = await createCloudJobResponse({
      user: USER,
      request: jsonRequest(VALID_BODY),
      admin,
      envCap: 3,
      admins: NO_ADMINS,
    });

    expect(await res.text()).toBe(
      '{"error":{"code":"daily_cap_reached","message":"The daily Cloud AI limit has been reached. Please try again tomorrow."}}',
    );
  });

  it("answers 200 with the job on admitted", async () => {
    const { admin, rpc, createSignedUploadUrl } = makeStubAdmin({ outcome: "admitted" });

    const res = await createCloudJobResponse({
      user: USER,
      request: jsonRequest(VALID_BODY),
      admin,
      envCap: 3,
      admins: NO_ADMINS,
    });

    expect(res.status).toBe(200);
    const body = await readBody(res);
    // CreatePhotoJobResponse shape.
    expect(typeof body.jobId).toBe("string");
    expect(body.uploadUrl).toBe("https://signed.test/upload");
    expect(body.uploadToken).toBe("tok-123");
    expect(body.sourcePath).toContain(`${USER.id}/`);
    expect(createSignedUploadUrl).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it("answers 500 internal_error for an unknown reason — contract drift is a fault, not a limit", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { admin } = makeStubAdmin({ outcome: "weekly_cap" });

    const res = await createCloudJobResponse({
      user: USER,
      request: jsonRequest(VALID_BODY),
      admin,
      envCap: 3,
      admins: NO_ADMINS,
    });

    expect(res.status).toBe(500);
    expect((await readBody(res)).error?.code).toBe("internal_error");
  });

  it("answers 500 for the old boolean result (an un-migrated database)", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { admin } = makeStubAdmin({ outcome: true });

    const res = await createCloudJobResponse({
      user: USER,
      request: jsonRequest(VALID_BODY),
      admin,
      envCap: 3,
      admins: NO_ADMINS,
    });

    expect(res.status).toBe(500);
  });
});

describe("createCloudJobResponse — env override (CLOUD_DAILY_CAP)", () => {
  it("answers env 0 with 503 cloud_paused, before any database or storage work", async () => {
    const { admin, from, rpc, createSignedUploadUrl } = makeStubAdmin();

    const res = await createCloudJobResponse({
      user: USER,
      request: jsonRequest(VALID_BODY),
      admin,
      envCap: 0,
      admins: NO_ADMINS,
    });

    expect(res.status).toBe(503);
    const body = await readBody(res);
    expect(body).toEqual({ error: { code: "cloud_paused", message: PAUSED_MESSAGE } });
    expect("status" in body).toBe(false);
    // A pause is not a used-up day: no sweep, no admission, no signed URL.
    expect(from).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
    expect(createSignedUploadUrl).not.toHaveBeenCalled();
  });

  it("sends the int4 maximum when the env override is unset, so the database caps rule alone", async () => {
    const { admin, rpc } = makeStubAdmin();

    const res = await createCloudJobResponse({
      user: USER,
      request: jsonRequest(VALID_BODY),
      admin,
      envCap: undefined,
      admins: NO_ADMINS,
    });

    expect(res.status).toBe(200);
    expect(rpc).toHaveBeenCalledWith("admit_cloud_job", expect.objectContaining({ p_env_cap: INT4_MAX }));
  });

  it("passes a configured positive override through unchanged, as the ceiling", async () => {
    const { admin, rpc } = makeStubAdmin();

    await createCloudJobResponse({ user: USER, request: jsonRequest(VALID_BODY), admin, envCap: 2, admins: NO_ADMINS });

    expect(rpc).toHaveBeenCalledWith("admit_cloud_job", expect.objectContaining({ p_env_cap: 2 }));
  });

  it("forwards the body's pathId as p_path_id, never null, and does not bypass the pause for a non-admin", async () => {
    const { admin, rpc } = makeStubAdmin();
    const body = { ...VALID_BODY, pathId: "sunburst" };

    await createCloudJobResponse({ user: USER, request: jsonRequest(body), admin, envCap: 3, admins: NO_ADMINS });

    expect(rpc).toHaveBeenCalledWith(
      "admit_cloud_job",
      expect.objectContaining({ p_path_id: "sunburst", p_bypass_pause: false, p_allow_test_path: false }),
    );
  });
});

describe("createCloudJobResponse — S-12 Bread params reach the guarded write", () => {
  it("passes the body's gamma/strength through to the admission RPC", async () => {
    const { admin, rpc } = makeStubAdmin();
    const body = { ...VALID_BODY, gamma: 1.1, strength: 0.05 } as const;

    const res = await createCloudJobResponse({
      user: USER,
      request: jsonRequest(body),
      admin,
      envCap: 3,
      admins: NO_ADMINS,
    });

    expect(res.status).toBe(200);
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith(
      "admit_cloud_job",
      expect.objectContaining({ p_user_id: USER.id, p_gamma: 1.1, p_strength: 0.05, p_env_cap: 3 }),
    );
  });

  it("sends null gamma/strength when the body omits them (server falls back to defaults)", async () => {
    const { admin, rpc } = makeStubAdmin();

    const res = await createCloudJobResponse({
      user: USER,
      request: jsonRequest(VALID_BODY),
      admin,
      envCap: 3,
      admins: NO_ADMINS,
    });

    expect(res.status).toBe(200);
    expect(rpc).toHaveBeenCalledWith("admit_cloud_job", expect.objectContaining({ p_gamma: null, p_strength: null }));
  });

  it("rejects an out-of-range strength (>0.2) with 400 before any admission", async () => {
    const { admin, rpc, createSignedUploadUrl } = makeStubAdmin();
    const body = { ...VALID_BODY, strength: 0.5 };

    const res = await createCloudJobResponse({
      user: USER,
      request: jsonRequest(body),
      admin,
      envCap: 3,
      admins: NO_ADMINS,
    });

    expect(res.status).toBe(400);
    const parsed = await readBody(res);
    expect(parsed.error?.code).toBe("invalid_body");
    expect(rpc).not.toHaveBeenCalled();
    expect(createSignedUploadUrl).not.toHaveBeenCalled();
  });
});

it("rejects malformed JSON before any create-job policy or storage I/O", async () => {
  const { admin, from, rpc, createSignedUploadUrl } = makeStubAdmin();
  const request = new Request("https://example.test/api/enhance/cloud/create-job", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{nope",
  });

  const res = await createCloudJobResponse({ user: USER, request, admin, envCap: 3, admins: NO_ADMINS });

  expect(res.status).toBe(400);
  expect(await readBody(res)).toEqual({ error: { code: "invalid_body", message: "Request body must be valid JSON." } });
  expect(from).not.toHaveBeenCalled();
  expect(rpc).not.toHaveBeenCalled();
  expect(createSignedUploadUrl).not.toHaveBeenCalled();
});

describe("createCloudJobResponse — admission warnings", () => {
  afterEach(() => {
    // The capture hook is module-level state on photo-job.service. Leaving it set
    // would leak this test's spy into every sibling test in the run.
    setObservabilityWarnCapture(() => undefined);
    vi.restoreAllMocks();
  });

  it.each([
    { outcome: "monthly_budget", status: 429, warnings: 0 },
    { outcome: "no_path", status: 503, warnings: 1 },
  ])("returns $status and emits $warnings warnings for $outcome", async ({ outcome, status, warnings }) => {
    const { admin, createSignedUploadUrl } = makeStubAdmin({ outcome });
    const capture = vi.fn();
    setObservabilityWarnCapture(capture);
    const consoleWarn = vi.spyOn(console, "warn").mockImplementation(() => undefined);

    const res = await createCloudJobResponse({
      user: USER,
      request: jsonRequest(VALID_BODY),
      admin,
      envCap: 3,
      admins: NO_ADMINS,
    });

    expect(res.status).toBe(status);
    expect(createSignedUploadUrl).toHaveBeenCalledTimes(1);
    expect(capture).toHaveBeenCalledTimes(warnings);
    expect(consoleWarn).toHaveBeenCalledTimes(warnings);
  });
});

/**
 * Hermetic route-boundary test for the cloud-AI auth gate (Risk #2: an
 * unauthorized request must not reach Cloud AI processing).
 *
 * The NEW signal is the same shape as the cap tests above, one step earlier in
 * the sequence: an anonymous request (`user: null`) is rejected with 401 at the
 * boundary BEFORE any admission / signed-URL side-effect — so a missing session
 * can never mint a signed upload URL or create a job row. The full-stack 401 is
 * already covered by the slow E2E (tests/e2e/seed.spec.ts); this pins the gate
 * at the cheap hermetic layer. The env override is irrelevant — the auth guard is
 * the handler's first statement, before any admission work.
 */
describe("createCloudJobResponse — anonymous auth gate (Risk #2)", () => {
  it("rejects an anonymous request with 401 and the exact contract, before any admission or signed URL", async () => {
    const { admin, rpc, createSignedUploadUrl } = makeStubAdmin();

    const res = await createCloudJobResponse({
      user: null,
      request: jsonRequest(VALID_BODY),
      admin,
      envCap: 3,
      admins: NO_ADMINS,
    });

    expect(res.status).toBe(401);
    const body = await readBody(res);
    expect(body).toEqual({ error: { code: "unauthorized", message: "Sign in to use Cloud AI." } });
    // CLAUDE.md envelope: no `status` field leaks into the body.
    expect("status" in body).toBe(false);
    // Reject-BEFORE-side-effects: an anonymous caller never reaches storage or
    // the DB. A status-only assertion would miss a gate placed after the work;
    // these not-called assertions are what catch it.
    expect(rpc).not.toHaveBeenCalled();
    expect(createSignedUploadUrl).not.toHaveBeenCalled();
  });
});

/**
 * The confirmed path (change `gpt-image-26-sunburst-delivery`, Phase 2). The page
 * sends the path it showed; a body without it predates the contract and must
 * reload rather than reach a path whose consent it never displayed.
 */
describe("createCloudJobResponse — required pathId", () => {
  it.each([
    { label: "missing", body: { fileExtension: "jpg", mimeType: "image/jpeg" } },
    { label: "empty", body: { ...VALID_BODY, pathId: "" } },
    { label: "upper-case", body: { ...VALID_BODY, pathId: "Bread" } },
    { label: "too long", body: { ...VALID_BODY, pathId: "a".repeat(33) } },
    { label: "not a string", body: { ...VALID_BODY, pathId: 7 } },
  ])("answers a $label pathId with 400 and the reload message, before any work", async ({ body }) => {
    const { admin, from, rpc, createSignedUploadUrl } = makeStubAdmin();

    const res = await createCloudJobResponse({
      user: USER,
      request: jsonRequest(body),
      admin,
      envCap: 3,
      admins: NO_ADMINS,
    });

    expect(res.status).toBe(400);
    expect(await readBody(res)).toEqual({ error: { code: "invalid_body", message: STALE_PAGE_MESSAGE } });
    expect(from).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
    expect(createSignedUploadUrl).not.toHaveBeenCalled();
  });

  it("sends the exact text the browser recognises as the reload message", () => {
    // cloud-upload.client.ts maps this 400 by its message; a drift on either side
    // would show stale-page users the photo-format advice again.
    expect(STALE_PAGE_MESSAGE).toBe(STRINGS.uploadErrors.stalePage);
  });

  it("gives the reload message when a bad pathId comes with a bad fileExtension", async () => {
    const { admin, rpc } = makeStubAdmin();

    const res = await createCloudJobResponse({
      user: USER,
      request: jsonRequest({ ...VALID_BODY, fileExtension: "gif", pathId: "Bread" }),
      admin,
      envCap: 3,
      admins: NO_ADMINS,
    });

    expect(res.status).toBe(400);
    expect(await readBody(res)).toEqual({ error: { code: "invalid_body", message: STALE_PAGE_MESSAGE } });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("keeps the format message for a bad fileExtension when pathId is valid", async () => {
    const { admin } = makeStubAdmin();

    const res = await createCloudJobResponse({
      user: USER,
      request: jsonRequest({ ...VALID_BODY, fileExtension: "gif" }),
      admin,
      envCap: 3,
      admins: NO_ADMINS,
    });

    expect(res.status).toBe(400);
    expect((await readBody(res)).error?.message).toBe("Expected fileExtension (jpg|png) and matching mimeType.");
  });
});

/**
 * The maintainer bypass (Phase 2). An admin passes the env `0` kill-switch and
 * asks the database to skip its pause flag; every cap, budget and a positive
 * env ceiling still apply. A non-admin is unchanged.
 */
describe("createCloudJobResponse — maintainer pause bypass", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("a non-admin with env 0 gets 503 before any RPC", async () => {
    const { admin, from, rpc, createSignedUploadUrl } = makeStubAdmin();

    const res = await createCloudJobResponse({
      user: USER,
      request: jsonRequest(VALID_BODY),
      admin,
      envCap: 0,
      admins: NO_ADMINS,
    });

    expect(res.status).toBe(503);
    expect((await readBody(res)).error?.code).toBe("cloud_paused");
    expect(from).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
    expect(createSignedUploadUrl).not.toHaveBeenCalled();
  });

  it("a signed-in user not on a configured allowlist gets 503 at env 0 before any RPC", async () => {
    const { admin, from, rpc, createSignedUploadUrl } = makeStubAdmin();

    const res = await createCloudJobResponse({
      user: USER,
      request: jsonRequest(VALID_BODY),
      admin,
      envCap: 0,
      admins: USER_NOT_ADMIN,
    });

    expect(res.status).toBe(503);
    expect((await readBody(res)).error?.code).toBe("cloud_paused");
    expect(from).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
    expect(createSignedUploadUrl).not.toHaveBeenCalled();
  });

  it("a signed-in user not on a configured allowlist never asks the database to bypass its pause", async () => {
    const { admin, rpc } = makeStubAdmin();

    await createCloudJobResponse({
      user: USER,
      request: jsonRequest(VALID_BODY),
      admin,
      envCap: undefined,
      admins: USER_NOT_ADMIN,
    });

    expect(rpc).toHaveBeenCalledWith(
      "admit_cloud_job",
      expect.objectContaining({ p_bypass_pause: false, p_allow_test_path: false }),
    );
  });

  it("an admin with env 0 reaches the database with the bypass and no env ceiling", async () => {
    const { admin, rpc } = makeStubAdmin();

    const res = await createCloudJobResponse({
      user: USER,
      request: jsonRequest(VALID_BODY),
      admin,
      envCap: 0,
      admins: USER_IS_ADMIN,
    });

    expect(res.status).toBe(200);
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith(
      "admit_cloud_job",
      expect.objectContaining({
        p_bypass_pause: true,
        p_allow_test_path: true,
        p_env_cap: INT4_MAX,
        p_path_id: "bread",
      }),
    );
  });

  it("an admin still gets 503 when the database answers paused", async () => {
    const { admin } = makeStubAdmin({ outcome: "paused" });

    const res = await createCloudJobResponse({
      user: USER,
      request: jsonRequest(VALID_BODY),
      admin,
      envCap: 0,
      admins: USER_IS_ADMIN,
    });

    expect(res.status).toBe(503);
    expect(await readBody(res)).toEqual({ error: { code: "cloud_paused", message: PAUSED_MESSAGE } });
  });

  it("an admin still gets the cap response when the database answers daily_cap", async () => {
    const { admin } = makeStubAdmin({ outcome: "daily_cap" });

    const res = await createCloudJobResponse({
      user: USER,
      request: jsonRequest(VALID_BODY),
      admin,
      envCap: 0,
      admins: USER_IS_ADMIN,
    });

    expect(res.status).toBe(429);
    expect((await readBody(res)).error?.code).toBe("daily_cap_reached");
  });

  it("matches the session uuid against the allowlist case-insensitively", async () => {
    const { admin, rpc } = makeStubAdmin();

    // A uuid with letters: USER's all-digit id is unchanged by toUpperCase().
    const lettered = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
    await createCloudJobResponse({
      user: { id: lettered.toUpperCase() },
      request: jsonRequest(VALID_BODY),
      admin,
      envCap: 0,
      admins: parseAdminIds(lettered),
    });

    expect(rpc).toHaveBeenCalledWith("admit_cloud_job", expect.objectContaining({ p_bypass_pause: true }));
  });

  it("a positive env ceiling still applies to an admin", async () => {
    const { admin, rpc } = makeStubAdmin();

    await createCloudJobResponse({
      user: USER,
      request: jsonRequest(VALID_BODY),
      admin,
      envCap: 5,
      admins: USER_IS_ADMIN,
    });

    expect(rpc).toHaveBeenCalledWith(
      "admit_cloud_job",
      expect.objectContaining({ p_env_cap: 5, p_bypass_pause: true }),
    );
  });

  it("an admin naming the admin test path reaches the database with p_allow_test_path true", async () => {
    const { admin, rpc } = makeStubAdmin();

    const res = await createCloudJobResponse({
      user: USER,
      request: jsonRequest({ ...VALID_BODY, pathId: "maxim" }),
      admin,
      envCap: undefined,
      admins: USER_IS_ADMIN,
    });

    expect(res.status).toBe(200);
    expect(rpc).toHaveBeenCalledWith(
      "admit_cloud_job",
      expect.objectContaining({ p_path_id: "maxim", p_allow_test_path: true, p_bypass_pause: true }),
    );
  });

  it("a non-admin naming the admin test path is sent with p_allow_test_path false, and no_path still maps to 503", async () => {
    const { admin, rpc } = makeStubAdmin({ outcome: "no_path" });
    vi.spyOn(console, "warn").mockImplementation(() => undefined);

    const res = await createCloudJobResponse({
      user: USER,
      request: jsonRequest({ ...VALID_BODY, pathId: "maxim", allowTestPath: true }),
      admin,
      envCap: undefined,
      admins: USER_NOT_ADMIN,
    });

    // A body field cannot unlock it: the schema strips the unknown key, and the
    // flag comes from the session alone.
    expect(rpc).toHaveBeenCalledWith(
      "admit_cloud_job",
      expect.objectContaining({ p_path_id: "maxim", p_allow_test_path: false }),
    );
    expect(res.status).toBe(503);
    expect((await readBody(res)).error?.code).toBe("cloud_paused");
  });

  it("an anonymous caller gets 401 before any admission, even with an allowlist configured", async () => {
    const { admin, rpc } = makeStubAdmin();

    const res = await createCloudJobResponse({
      user: null,
      request: jsonRequest(VALID_BODY),
      admin,
      envCap: 0,
      admins: USER_IS_ADMIN,
    });

    expect(res.status).toBe(401);
    expect(rpc).not.toHaveBeenCalled();
  });
});
