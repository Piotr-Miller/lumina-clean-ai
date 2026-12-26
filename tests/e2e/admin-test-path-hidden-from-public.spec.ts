/**
 * admin-test-path-hidden-from-public.spec.ts
 *
 * change: context/archive/2026-12-23-cloud-admin-test-path/plan.md, Phase 4
 * risk: the risk Phase 4 of change `cloud-admin-test-path` names — with an
 *       admin test path set in /admin/cloud, a signed-in non-admin is shown, or
 *       can submit to, a Cloud AI path the public must not use. One flow: with
 *       `cloud_settings.admin_test_path_id = 'maxim'` while `maxim` stays
 *       disabled and inactive, the storage-state user (a non-admin: the e2e
 *       server runs without ADMIN_USER_IDS) loads `/`, picks Cloud AI, and sees
 *       the public active path's mode (Bread's "Denoise strength" slider) with
 *       no admin test-path notice; a create-job POST from that page naming
 *       `maxim` answers 503 `cloud_paused` and creates no job, while the same
 *       request naming the active path is admitted.
 * seed: tests/e2e/seed.spec.ts
 *
 * Provenance: change `cloud-admin-test-path`, Phase 4, driven by /rune-e2e.
 *
 * The admitted control request is what makes the refusal mean something: it
 * is the same body from the same session with only `pathId` changed, so a 503
 * for `maxim` beside a 200 for the active path can only come from the path
 * resolution in `admit_cloud_job`, not from a pause, a cap or the env
 * kill-switch. Its job stays `queued` (the DB trigger is inert, checked by
 * `assertDispatchInert`) and is deleted in teardown, with any job a regression
 * admitted on `maxim`.
 *
 * Preconditions (hard-fail loudly, never silently skip — tests/env.ts
 * convention):
 *   - local stack + app (Playwright's webServer); SUPABASE_URL +
 *     SUPABASE_SERVICE_ROLE_KEY exported; the stack unpaused as
 *     tests/README.md describes (a paused stack answers 503 to every
 *     create-job, whatever its path, and this spec refuses to run on it);
 *   - the seeded path baseline: Bread enabled and active, MAXIM disabled and
 *     inactive, and no admin test path set;
 *   - this spec runs in its own `cloud-admin-test-path` project, after the
 *     MAXIM spec (playwright.config.ts): it needs `maxim` inactive, which that
 *     spec changes while it runs, and it holds `cloud_settings` while it runs,
 *     so it needs exclusive use of the local stack like the path-switching
 *     specs (tests/e2e/RULES.md).
 *
 * The admin (service-role) client is used for setup, cleanup and harness
 * sanity, and for one check the plan names that no page or response can show:
 * that the refused request inserted no job row.
 */
import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import { adminClient as sharedAdminClient } from "./helpers/env";
import { readCloudPaths } from "./helpers/cloud-paths";
import { assertDispatchInert } from "./helpers/dispatch-preflight";
import { deleteCapturedJob, runTeardown } from "./helpers/teardown";

const SPEC = "admin-test-path-hidden-from-public.spec.ts";

test.setTimeout(60_000);

// Unique run marker for the upload name. Rows are correlated by captured ids only:
// the storageState account is shared with other specs.
const RUN_ID = `e2e-admin-test-path-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

const TEST_PATH = "maxim";
const UPLOAD_PATH = "tests/e2e/fixtures/night-rgb.jpg";
const CREATE_JOB = "/api/enhance/cloud/create-job";
// The notice reads "Admin test path: <id>. …" (src/lib/enhance-strings.ts, `adminTest.notice`).
const ADMIN_NOTICE = /Admin test path:/;
const RECOVERY =
  "An earlier run was probably killed before its cleanup. Clear the admin test path in /admin/cloud, or run " +
  `npx supabase db query --local "update public.cloud_settings set admin_test_path_id = null"`;

function adminClient() {
  return sharedAdminClient(SPEC);
}

interface SettingsRow {
  paused: boolean;
  admin_test_path_id: string | null;
  revision: number;
}

/** The forged request, sent by the page's own fetch so it carries the page's session cookies. */
interface CreateJobReply {
  status: number;
  body: { jobId?: string; error?: { code?: string } } | null;
}

test.describe("A non-admin never sees or reaches the admin test path", () => {
  // This spec submits Cloud jobs: refuse a stack whose Vault could dispatch one
  // to a paid provider (helpers/dispatch-preflight.ts; tests/e2e/RULES.md).
  test.beforeAll(() => assertDispatchInert(SPEC));

  // The admin_test_path_id this spec replaced, and the revision its own write produced.
  let heldSetting: { original: string | null; revision: number } | null = null;
  const capturedJobs: string[] = [];

  // Cleanup — every step runs, whatever fails or stalls before it, and every error
  // is reported (helpers/teardown.ts). The shared state goes first: put back the
  // admin test path, but only if nobody changed cloud_settings since this spec's
  // write; then delete exactly the jobs this test captured.
  test.afterEach(async () => {
    await runTeardown(SPEC, [
      {
        label: "restore cloud_settings.admin_test_path_id",
        run: async (signal) => {
          const held = heldSetting;
          heldSetting = null;
          if (!held) return;
          if (signal.aborted) throw new Error("stopped: the teardown step timed out before the restore");
          const { data, error } = await adminClient()
            .from("cloud_settings")
            .update({ admin_test_path_id: held.original })
            .eq("revision", held.revision)
            .select("revision")
            .abortSignal(signal);
          if (error) throw new Error(`restoring admin_test_path_id failed: ${error.message}`);
          if (data.length !== 1) {
            throw new Error(
              `cloud_settings changed after this spec set admin_test_path_id (its write left revision ` +
                `${String(held.revision)}), so it was not restored to ${String(held.original)}. ${RECOVERY}`,
            );
          }
        },
      },
      {
        label: "delete the captured jobs and their storage",
        run: async () => {
          const ids = capturedJobs.splice(0);
          const admin = adminClient();
          const failures: string[] = [];
          for (const id of ids) {
            try {
              await deleteCapturedJob(admin, id);
            } catch (err) {
              failures.push(err instanceof Error ? err.message : String(err));
            }
          }
          if (failures.length > 0) throw new Error(failures.join("; "));
        },
      },
    ]);
  });

  test("with an admin test path set, a signed-in non-admin sees the public path's mode with no admin notice, and a create-job naming the test path answers 503 cloud_paused and creates no job, while the same request naming the active path is admitted", async ({
    page,
  }) => {
    const admin = adminClient();

    // ——— Baseline: unpaused, Bread active, MAXIM disabled and inactive, no test path ———
    const settings = await admin
      .from("cloud_settings")
      .select("paused, admin_test_path_id, revision")
      .maybeSingle<SettingsRow>();
    if (settings.error || !settings.data) {
      throw new Error(
        `${SPEC} setup: reading cloud_settings failed (${settings.error?.message ?? "no row"}) — run npx supabase db reset.`,
      );
    }
    if (settings.data.paused) {
      throw new Error(
        `${SPEC} setup: the local Cloud AI policy is paused, so every create-job answers 503 cloud_paused ` +
          "whatever its path and this spec would prove nothing. Unpause it as tests/README.md describes " +
          '("The stubbed E2E stack needs the same unpause").',
      );
    }
    if (settings.data.admin_test_path_id !== null) {
      throw new Error(
        `${SPEC} setup: an admin test path is already set (${settings.data.admin_test_path_id}). ${RECOVERY}`,
      );
    }
    const paths = await readCloudPaths(SPEC);
    const active = paths.find((p) => p.is_active && p.enabled);
    const testPath = paths.find((p) => p.id === TEST_PATH);
    if (active?.id !== "bread" || !testPath || testPath.enabled || testPath.is_active) {
      throw new Error(
        `${SPEC} setup: the local cloud paths are not at the baseline (Bread active, MAXIM disabled and inactive): ` +
          `${JSON.stringify(paths.map((p) => ({ id: p.id, enabled: p.enabled, is_active: p.is_active })))}. ` +
          "An earlier run was probably killed before its cleanup. Re-activate Bread and disable MAXIM in " +
          "/admin/cloud, or run npx supabase db reset and the unpause in tests/README.md.",
      );
    }

    // ——— Set the admin test path BEFORE the page renders (it is read per request) ———
    const set = await admin
      .from("cloud_settings")
      .update({ admin_test_path_id: TEST_PATH })
      .eq("revision", settings.data.revision)
      .select("revision")
      .overrideTypes<{ revision: number }[], { merge: false }>();
    if (set.error || set.data.length !== 1) {
      throw new Error(
        `${SPEC} setup: setting admin_test_path_id = ${TEST_PATH} failed ` +
          `(${set.error?.message ?? "cloud_settings changed during setup"}).`,
      );
    }
    heldSetting = { original: settings.data.admin_test_path_id, revision: set.data[0].revision };

    // ——— What a signed-in non-admin sees ———
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "Fix your night photos" })).toBeVisible();

    // Retry the upload until the hydrated island reacts — state, not time.
    const uploadBytes = readFileSync(UPLOAD_PATH);
    await expect(async () => {
      await page.getByLabel("Upload an image").setInputFiles({
        name: `${RUN_ID}.jpg`,
        mimeType: "image/jpeg",
        buffer: uploadBytes,
      });
      await expect(page.getByRole("button", { name: "Enhance" })).toBeVisible({ timeout: 1500 });
    }).toPass({ timeout: 15_000 });

    await page.getByRole("group", { name: "Processing engine" }).getByRole("button", { name: "Cloud AI" }).click();
    // The public active path's mode: Bread's panel has a denoise-strength slider; MAXIM's has only brightness.
    await expect(page.getByRole("slider", { name: "Denoise strength" })).toBeVisible();
    await expect(page.getByText(ADMIN_NOTICE), "a non-admin never sees the admin test-path notice").toHaveCount(0);

    // ——— What that page's session can submit ———
    const createJob = (pathId: string) =>
      page.evaluate(
        async ({ url, body }) => {
          const res = await fetch(url, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(body),
          });
          let parsed: unknown = null;
          try {
            parsed = await res.json();
          } catch {
            parsed = null;
          }
          return { status: res.status, body: parsed } as CreateJobReply;
        },
        { url: CREATE_JOB, body: { fileExtension: "jpg", mimeType: "image/jpeg", pathId } },
      );

    // The job-row window opens just before the forged request (host and stack share one
    // clock; the margin only absorbs rounding). Nothing else writes jobs on the test path
    // meanwhile: this project runs alone, after the MAXIM spec.
    const sentAt = new Date(Date.now() - 2_000).toISOString();
    const forged = await createJob(TEST_PATH);
    // A regression that admits it leaves a job: capture it for cleanup before asserting.
    if (forged.body?.jobId) capturedJobs.push(forged.body.jobId);
    expect(
      { status: forged.status, code: forged.body?.error?.code },
      `a create-job naming the admin test path "${TEST_PATH}" is refused for a non-admin`,
    ).toEqual({ status: 503, code: "cloud_paused" });

    const control = await createJob(active.id);
    if (control.body?.jobId) capturedJobs.push(control.body.jobId);
    expect(
      { status: control.status, hasJob: typeof control.body?.jobId === "string" },
      `the same request naming the active path "${active.id}" is admitted (body: ${JSON.stringify(control.body?.error ?? null)})`,
    ).toEqual({ status: 200, hasJob: true });

    // No job row on the test path for this user since the forged request: the refusal
    // inserted nothing. The control job's row names the session's user.
    const controlJobId = control.body?.jobId ?? "";
    const owner = await admin.from("jobs").select("user_id").eq("id", controlJobId).maybeSingle<{ user_id: string }>();
    if (owner.error || !owner.data) {
      throw new Error(`${SPEC}: reading the control job ${controlJobId} failed (${owner.error?.message ?? "no row"})`);
    }
    const onTestPath = await admin
      .from("jobs")
      .select("id")
      .eq("user_id", owner.data.user_id)
      .eq("path_id", TEST_PATH)
      .gte("created_at", sentAt)
      .overrideTypes<{ id: string }[], { merge: false }>();
    if (onTestPath.error) throw new Error(`${SPEC}: reading ${TEST_PATH} jobs failed (${onTestPath.error.message})`);
    // Anything found was inserted by this test's own requests: delete it in teardown.
    for (const { id } of onTestPath.data) if (!capturedJobs.includes(id)) capturedJobs.push(id);
    expect(onTestPath.data, `no job on "${TEST_PATH}" was created for the non-admin`).toEqual([]);
  });
});
