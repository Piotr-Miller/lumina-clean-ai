import { describe, expect, it, vi } from "vitest";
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

  for (const reason of ["paused", "no_path", "daily_cap", "monthly_cap", "daily_budget", "monthly_budget"]) {
    it(`returns { rejected: "${reason}" } (does not throw) for that decline, and warns naming it`, async () => {
      const { admin, rpc } = makeStubAdmin({ outcome: reason });
      const captured: string[] = [];
      setObservabilityWarnCapture((msg) => captured.push(msg));
      const consoleWarn = vi.spyOn(console, "warn").mockImplementation(() => undefined);

      await expect(createPhotoJob(admin, CREATE_CMD)).resolves.toEqual({ rejected: reason });
      expect(rpc).toHaveBeenCalledTimes(1);
      const expected = `createPhotoJob: admit_cloud_job declined admission (${reason}, envCap=3)`;
      expect(captured).toEqual([expected]);
      expect(consoleWarn).toHaveBeenCalledWith(expected);

      setObservabilityWarnCapture(() => undefined);
      consoleWarn.mockRestore();
    });
  }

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
      // The decline warning is a signal operators watch; a fault must not fire it.
      expect(captured).toHaveLength(0);
      setObservabilityWarnCapture(() => undefined);
    });
  }

  it("passes the env override, the active-path request, the server-derived path and the S-12 Bread params", async () => {
    const { admin, rpc } = makeStubAdmin();

    const res = await createPhotoJob(admin, { ...CREATE_CMD, envCap: 7, gamma: 1.1, strength: 0.05 });
    if ("rejected" in res) throw new Error("expected admission");

    expect(rpc).toHaveBeenCalledWith("admit_cloud_job", {
      p_job_id: res.jobId,
      p_user_id: CREATE_CMD.userId,
      p_source_path: `${CREATE_CMD.userId}/${res.jobId}/source.jpg`,
      p_gamma: 1.1,
      p_strength: 0.05,
      p_path_id: null,
      // The override reaches the database gate — a dropped value here would
      // silently remove the operator's ceiling.
      p_env_cap: 7,
    });
  });

  it("sends null gamma/strength to the RPC when the command omits them", async () => {
    const { admin, rpc } = makeStubAdmin();

    await createPhotoJob(admin, CREATE_CMD);

    expect(rpc).toHaveBeenCalledWith("admit_cloud_job", expect.objectContaining({ p_gamma: null, p_strength: null }));
  });
});
