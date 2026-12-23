/**
 * cloud-stall-surfaces-timeout.spec.ts
 *
 * risk: context/foundation/test-plan.md §2 Risk #1 (stall half — "a job that
 *       never receives a valid terminal callback surfaces a terminal failure
 *       within the watchdog budget (never hangs forever)"). The north-star
 *       spec proves the happy half; this spec proves a stuck job ends in a
 *       clear, actionable failure instead of an eternal spinner.
 * seed: tests/e2e/seed.spec.ts
 *
 * Stub boundary: NOTHING is mocked. The stall fixture is the ABSENCE of the
 * pipeline: with the DB webhook unwired (Vault/GUC unset — the local/CI
 * default) a submitted row simply stays `queued`. The client's queued
 * watchdog (QUEUED_WATCHDOG_MS = 30s, useCloudJob.ts) must re-read the row
 * (never blindly fail), see it genuinely still `queued`, flip it `failed`
 * server-side via POST /api/enhance/cloud/timeout, and surface the timeout
 * alert with retry actions. No fixture server (the port-8787 single-spec
 * rule in RULES.md stays with the north-star spec), no functions serve, no
 * Realtime warmup — the deadline path is read-driven, not event-driven.
 *
 * Preconditions (hard-fail loudly, never silently skip — tests/env.ts
 * convention):
 *   - local stack + dev server running (tests/README.md);
 *     SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY exported;
 *   - the DB webhook UNWIRED (the local/CI default). A wired local pipeline
 *     would legitimately advance the row past `queued` and this spec would
 *     never observe the 30 s timeout — if it goes red with a slider/success
 *     state on screen, check the webhook wiring before suspecting the app.
 *
 * The admin (service-role) client is used for cleanup and for ONE guard on the
 * environment: with the serve env's CLOUD_PIPELINE_ENABLED=true (change
 * `gpt-image-26-sunburst-delivery`), the stalled job's `provider_called_at`
 * must stay null — proof the no-op DB trigger, not luck, kept it queued. Every
 * user-facing assertion is on the rendered UI.
 */
import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import { adminClient as sharedAdminClient } from "./helpers/env";
import { assertDispatchInert } from "./helpers/dispatch-preflight";
import { expectOkResponse } from "./helpers/expect-response";

// The wait crosses Playwright's default 30 s test timeout by design: the
// watchdog budget itself is 30 s (plus re-read + render). 75 s leaves outer
// margin for a cold CI webServer (on-demand Astro compile on first hit) plus
// the up-to-15 s hydration retry AHEAD of the 30 s watchdog — internal
// layering stays 30 s watchdog < 40 s alert budget < test timeout. Scoped to
// this file; the rest of the gate stays fast.
test.setTimeout(75_000);

// Unique run marker — the upload name derives from it so parallel runs never
// collide. The job row is correlated by the CAPTURED jobId only: the
// storageState account is shared with the other specs, so "all rows for the
// user" is never this test's to touch.
const RUN_ID = `e2e-stall-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

// Same real RGB JPG the north-star spec uploads — the create-job contract and
// the signed PUT are identical; only the aftermath differs (nothing arrives).
const FIXTURE_PATH = "tests/e2e/fixtures/night-rgb.jpg";

// Shared guarded client (helpers/env.ts): hard-fails on missing env AND on a
// non-local SUPABASE_URL — this suite must never run its admin deletes remotely.
function adminClient() {
  return sharedAdminClient("cloud-stall-surfaces-timeout.spec.ts");
}

test.describe("Risk #1 (stall half): a stuck cloud job surfaces a terminal failure, never an eternal spinner", () => {
  // Before any test here can submit: refuse a stack whose Vault could dispatch a job
  // to a paid provider (helpers/dispatch-preflight.ts; tests/e2e/RULES.md).
  test.beforeAll(() => assertDispatchInert("cloud-stall-surfaces-timeout.spec.ts"));

  let jobId: string | null = null;

  // Cleanup — delete exactly what this test created: the captured job row and
  // its storage prefix. The timeout endpoint flipped the row `failed`
  // server-side and its retention contract usually already deleted the source
  // object (markPendingJobFailedForOwner) — the prefix is swept defensively
  // for whatever remains. Idempotent: list-then-remove tolerates the
  // already-empty case. The shared e2e user stays — it belongs to the setup
  // project.
  test.afterEach(async () => {
    if (jobId) {
      const admin = adminClient();
      const { data: row } = await admin
        .from("jobs")
        .select("user_id")
        .eq("id", jobId)
        .maybeSingle<{ user_id: string }>();
      if (row) {
        const prefix = `${row.user_id}/${jobId}`;
        const { data: objects } = await admin.storage.from("photos").list(prefix);
        if (objects && objects.length > 0) {
          await admin.storage.from("photos").remove(objects.map((o) => `${prefix}/${o.name}`));
        }
        await admin.from("jobs").delete().eq("id", jobId);
      }
      jobId = null;
    }
  });

  test("signed-in upload → Cloud AI → pipeline never advances → timeout alert with retry actions replaces the spinner", async ({
    page,
  }) => {
    // Hard-fail the env guard BEFORE any data exists: cleanup needs the
    // service-role client, so prove it's buildable (and local) up front —
    // otherwise a missing env would surface only in afterEach, after the job
    // row + storage object were created and became undeletable.
    adminClient();

    // ——— The REAL submit: what a signed-in user actually does ———
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "Fix your night photos" })).toBeVisible();

    // The uploader is a React island: its SSR markup (incl. the file input) is
    // present BEFORE hydration attaches the change handler, so an immediate
    // setInputFiles can fire into a not-yet-interactive input and be silently
    // lost. Retry the upload until the app visibly reacts — state, not time.
    const jpgBytes = readFileSync(FIXTURE_PATH);
    await expect(async () => {
      await page.getByLabel("Upload an image").setInputFiles({
        name: `${RUN_ID}.jpg`,
        mimeType: "image/jpeg",
        buffer: jpgBytes,
      });
      await expect(page.getByRole("button", { name: "Enhance" })).toBeVisible({ timeout: 1500 });
    }).toPass({ timeout: 15_000 });

    // storageState session ⇒ the Cloud AI gate is open for this visitor.
    await page.getByRole("group", { name: "Processing engine" }).getByRole("button", { name: "Cloud AI" }).click();

    // Arm the response capture BEFORE clicking — the create-job response's
    // jobId is the correlation key for cleanup.
    const createJobResponse = page.waitForResponse(
      (r) => r.url().includes("/api/enhance/cloud/create-job") && r.request().method() === "POST",
    );
    await page.getByRole("button", { name: "Process with Cloud AI" }).click();
    const createJob = await createJobResponse;
    await expectOkResponse(createJob, "create-job");
    jobId = ((await createJob.json()) as { jobId: string }).jobId;

    // The waiting branch proves the submit fully settled (the source PUT
    // landed) and the watchdog effect for this jobId is armed. From here the
    // test deliberately does NOTHING — the unwired pipeline is the stall.
    await expect(page.getByText("Enhancing in the cloud…")).toBeVisible();

    // ——— The risk assertion: the stall must surface, not spin forever ———
    // At QUEUED_WATCHDOG_MS (30 s) the client re-reads the row (never a blind
    // fail — a cold boot that reached `processing` must survive), sees it
    // genuinely still `queued`, and fails it. 40 s = 30 s budget + re-read +
    // render, state-based. The exact copy is the user-facing contract
    // (useCloudJob.ts TIMEOUT_MESSAGE).
    const alert = page.getByRole("alert");
    await expect(alert).toBeVisible({ timeout: 40_000 });
    await expect(alert).toHaveText("Cloud processing took too long. Please try again.");

    // The failure is actionable — both recovery paths are offered…
    await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Start over" })).toBeVisible();
    // …and the spinner is gone — Risk #1's wording is literally "permanent spinner".
    await expect(page.getByText("Enhancing in the cloud…")).not.toBeVisible();

    // The serve env now runs with CLOUD_PIPELINE_ENABLED=true (the Sunburst spec
    // needs `/start`), which is safe only while the DB trigger stays a no-op.
    // Nothing may have claimed THIS job for a provider: a set
    // `provider_called_at` means something called `/start` on a Bread job and
    // the stall above was not a stall (change `gpt-image-26-sunburst-delivery`,
    // Phase 5). The one database read this spec asserts on.
    // `error_code: "timeout"` is written only by the watchdog's timeout route
    // (timeout.handler.ts), so a stray `/start` — which fails the job with its
    // own code even where no provider token exists, as in CI — turns this red.
    // `provider_called_at` catches the same stray call on a machine that HAS a
    // token, where the provider would have been reached.
    const { data: row, error } = await adminClient()
      .from("jobs")
      .select("error_code, provider_called_at")
      .eq("id", jobId)
      .maybeSingle<{ error_code: string | null; provider_called_at: string | null }>();
    expect(error, "reading the stalled job's row").toBeNull();
    expect(row, "the stalled job's row still exists").not.toBeNull();
    expect(row?.error_code, "only the client watchdog failed the stalled job").toBe("timeout");
    expect(row?.provider_called_at, "no provider call was ever claimed for the stalled job").toBeNull();
  });
});
