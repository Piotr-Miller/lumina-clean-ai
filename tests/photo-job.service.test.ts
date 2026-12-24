import { afterEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createPhotoJob, setObservabilityWarnCapture } from "@/lib/services/photo-job.service";

/**
 * Fail-closed contract for {@link createPhotoJob} (Codex impl-review-phase-3 O1),
 * now over the FR-014 guarded write. A broken signed-URL mint or a faulting
 * admission RPC must THROW — never return a half-created job (no usable upload
 * URL, or a signed URL with no backing row). A *declined* admission is different:
 * it is a normal, typed outcome and returns `{ rejected: <reason> }`. Stub
 * admin: no DB / no `astro:env`, so this runs in plain Vitest.
 */
function makeStubAdmin(opts: { signError?: boolean; admitError?: boolean; outcome?: unknown } = {}) {
  const createSignedUploadUrl = vi
    .fn()
    .mockResolvedValue(
      opts.signError
        ? { data: null, error: { message: "sign boom" } }
        : { data: { signedUrl: "https://signed.test/upload", token: "tok-1" }, error: null },
    );
  // `admit_cloud_job` returns a text reason: "admitted" or a rejection; a
  // non-null `error` is a fault.
  const rpc = vi
    .fn()
    .mockResolvedValue(
      opts.admitError
        ? { data: null, error: { message: "rpc boom" } }
        : { data: "outcome" in opts ? opts.outcome : "admitted", error: null },
    );
  const admin = {
    rpc,
    storage: { from: vi.fn(() => ({ createSignedUploadUrl })) },
  };
  return { admin: admin as unknown as SupabaseClient, createSignedUploadUrl, rpc };
}

const CREATE_CMD = {
  userId: "11111111-1111-1111-1111-111111111111",
  fileExtension: "jpg",
  mimeType: "image/jpeg",
  pathId: "bread",
  bypassPause: false,
  allowTestPath: false,
  // Required: an omitted env override must not become "no ceiling" by accident.
  envCap: 3,
} as const;

describe("createPhotoJob — fail-closed on infra errors", () => {
  it("throws (does not return a job) when the signed upload URL cannot be minted", async () => {
    const { admin, rpc } = makeStubAdmin({ signError: true });
    await expect(createPhotoJob(admin, CREATE_CMD)).rejects.toThrow(/signed upload URL/);
    // Fail-closed: a failed sign must NOT proceed to admit a dangling row.
    expect(rpc).not.toHaveBeenCalled();
  });

  it("throws when the guarded admission RPC faults", async () => {
    const { admin } = makeStubAdmin({ admitError: true });
    // An RPC *error* is a fault, not a rejection — it must not be reported to the
    // caller as a cap decline (which would render as a 429 the user cannot act on).
    await expect(createPhotoJob(admin, CREATE_CMD)).rejects.toThrow(/guarded admission failed/);
  });
});

describe("createPhotoJob — guarded admission outcome", () => {
  afterEach(() => {
    setObservabilityWarnCapture(() => undefined);
    vi.restoreAllMocks();
  });

  it("returns the job on admitted", async () => {
    const { admin, rpc } = makeStubAdmin({ outcome: "admitted" });

    const res = await createPhotoJob(admin, CREATE_CMD);

    expect("rejected" in res).toBe(false);
    if ("rejected" in res) return;
    expect(res.uploadUrl).toBe("https://signed.test/upload");
    expect(res.uploadToken).toBe("tok-1");
    expect(res.sourcePath).toBe(`${CREATE_CMD.userId}/${res.jobId}/source.jpg`);
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it.each(["paused", "daily_cap", "monthly_cap", "daily_budget", "monthly_budget"])(
    "returns %s without a warning for an expected policy decline",
    async (reason) => {
      const { admin } = makeStubAdmin({ outcome: reason });
      const capture = vi.fn();
      setObservabilityWarnCapture(capture);
      const consoleWarn = vi.spyOn(console, "warn").mockImplementation(() => undefined);

      await expect(createPhotoJob(admin, CREATE_CMD)).resolves.toEqual({ rejected: reason });
      expect(capture).not.toHaveBeenCalled();
      expect(consoleWarn).not.toHaveBeenCalled();
    },
  );

  it("reports no_path as a warning naming the requested path, without claiming no path is active", async () => {
    const { admin } = makeStubAdmin({ outcome: "no_path" });
    const capture = vi.fn();
    setObservabilityWarnCapture(capture);
    const consoleWarn = vi.spyOn(console, "warn").mockImplementation(() => undefined);

    await expect(createPhotoJob(admin, { ...CREATE_CMD, pathId: "sunburst" })).resolves.toEqual({
      rejected: "no_path",
    });
    expect(capture).toHaveBeenCalledExactlyOnceWith(expect.stringContaining("no_path"));
    expect(consoleWarn).toHaveBeenCalledExactlyOnceWith(expect.stringContaining("no_path"));
    const message = String(capture.mock.calls[0][0]);
    // A stale page after an admin switch is the common cause; the message must
    // name the path asked for and must not assert a missing active path.
    expect(message).toContain('"sunburst"');
    expect(message).not.toMatch(/^createPhotoJob: no enabled active/);
  });

  for (const outcome of [null, true, false, "weekly_cap", 1]) {
    it(`throws on ${JSON.stringify(outcome)} — contract drift is a fault, not a limit`, async () => {
      // A null, the old boolean contract or an unknown reason means the database
      // and this code disagree. Reporting it as a rejection would tell the user
      // to wait for a broken deployment and swallow the 500 the route raises.
      // Still fail-closed for spend: no job is handed back, so nothing uploads.
      const { admin } = makeStubAdmin({ outcome });
      const captured: string[] = [];
      setObservabilityWarnCapture((msg) => captured.push(msg));

      await expect(createPhotoJob(admin, CREATE_CMD)).rejects.toThrow(/unknown result/);
      // Contract faults throw through the route's error path.
      expect(captured).toHaveLength(0);
    });
  }

  it("passes the env override, the requested path, both maintainer flags, the server-derived path and the S-12 Bread params", async () => {
    const { admin, rpc } = makeStubAdmin();

    const res = await createPhotoJob(admin, {
      ...CREATE_CMD,
      envCap: 7,
      pathId: "sunburst",
      bypassPause: true,
      allowTestPath: true,
      gamma: 1.1,
      strength: 0.05,
    });
    if ("rejected" in res) throw new Error("expected admission");

    expect(rpc).toHaveBeenCalledWith("admit_cloud_job", {
      p_job_id: res.jobId,
      p_user_id: CREATE_CMD.userId,
      p_source_path: `${CREATE_CMD.userId}/${res.jobId}/source.jpg`,
      p_gamma: 1.1,
      p_strength: 0.05,
      // The path the user was shown, never null: null would admit whatever is
      // active now, behind a consent the user never saw.
      p_path_id: "sunburst",
      // The override reaches the database gate — a dropped value here would
      // silently remove the operator's ceiling.
      p_env_cap: 7,
      p_bypass_pause: true,
      // Sent as given: the handler decides it from the session, never the body.
      p_allow_test_path: true,
    });
  });

  it("sends p_allow_test_path false for a command that does not allow the test path", async () => {
    const { admin, rpc } = makeStubAdmin();

    await createPhotoJob(admin, { ...CREATE_CMD, pathId: "maxim", bypassPause: true, allowTestPath: false });

    // The two flags are independent: the pause bypass never implies the test path.
    expect(rpc).toHaveBeenCalledWith(
      "admit_cloud_job",
      expect.objectContaining({ p_path_id: "maxim", p_bypass_pause: true, p_allow_test_path: false }),
    );
  });

  it("sends null gamma/strength to the RPC when the command omits them", async () => {
    const { admin, rpc } = makeStubAdmin();

    await createPhotoJob(admin, CREATE_CMD);

    expect(rpc).toHaveBeenCalledWith("admit_cloud_job", expect.objectContaining({ p_gamma: null, p_strength: null }));
  });
});
