/**
 * sunburst-generative-edit.spec.ts
 *
 * risk: context/foundation/test-plan.md §2 Risk #1 (happy half, on the new
 *       SYNCHRONOUS path — the user gets a RESULT, not a permanent spinner),
 *       plus the risk named by change `gpt-image-26-sunburst-delivery`, Phase 5:
 *       the sync path from `/start` to the browser never runs end to end, and
 *       the per-photo consent gate could be bypassed. One flow: with the
 *       `sunburst` path active, a signed-in user cannot process until they tick
 *       the OpenAI consent; after it, the job's `/start` makes ONE
 *       `/v1/images/edits` call inside `waitUntil`, the result renders in the
 *       slider via Realtime with the generative-edit warning beside Download,
 *       and the image that reached "OpenAI" carries no EXIF or GPS data.
 * seed: tests/e2e/seed.spec.ts
 *
 * Stub boundary: OpenAI — the only paid, non-deterministic external — is
 * replaced at the network layer by helpers/openai-stub.ts on the fixed port
 * 8787 (the function's E2E_OPENAI_BASE_URL seam, a loopback /
 * host.docker.internal origin only). The DB trigger is a no-op without Vault
 * secrets (the local/CI default), so this spec POSTs `/start` itself with the
 * serve env's DB_WEBHOOK_SECRET bearer, standing in for the trigger alone.
 * Everything else stays REAL: session auth (storageState), the server-rendered
 * active path, the browser redraw, the create-job API and its admission write,
 * the signed PUT, `/start`'s claim + source download + provider call, the
 * result upload, `markJobSucceeded`, the Realtime push and the slider render.
 * The source object cannot be read back afterwards — `markJobSucceeded`
 * deletes it — so the bytes the stub received are the evidence for the
 * EXIF/GPS assertion.
 *
 * Preconditions (hard-fail loudly, never silently skip — tests/env.ts
 * convention):
 *   - local stack + app (Playwright's webServer); SUPABASE_URL +
 *     SUPABASE_SERVICE_ROLE_KEY exported;
 *   - the enhance function served with the Sunburst seam env:
 *       npx supabase functions serve enhance --env-file supabase/functions/.env
 *     where the file carries CLOUD_PIPELINE_ENABLED=true, DB_WEBHOOK_SECRET,
 *     OPENAI_API_KEY=sk-e2e-not-a-real-key and
 *     E2E_OPENAI_BASE_URL=http://host.docker.internal:8787 (read at serve
 *     STARTUP — restart after edits). ⚠️ Never set E2E_OPENAI_BASE_URL in
 *     production.
 *   - this spec runs in its own `cloud-sunburst` project, after every other
 *     browser spec (playwright.config.ts): it switches the active Cloud AI path,
 *     which the page reads per request, so no other spec may render meanwhile.
 *
 * The admin (service-role) client is used ONLY for setup, cleanup and harness
 * sanity — every business assertion is on the rendered UI or on what the stub
 * received.
 */
import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import { adminClient as sharedAdminClient, supabaseEnv } from "./helpers/env";
import { assertDispatchInert } from "./helpers/dispatch-preflight";
import { expectOkResponse } from "./helpers/expect-response";
import { stripApp1Segments } from "./helpers/jpeg-exif";
import { readServeEnv, serveOpenAiStub, type OpenAiStub } from "./helpers/openai-stub";
import { ensureRealtimeReady } from "./helpers/realtime-ready";

const SPEC = "sunburst-generative-edit.spec.ts";

// Hydration retry + Realtime warmup + `/start` round trip; locally ~10 s.
test.setTimeout(60_000);

// Unique run marker for the upload name. The job row is correlated by the
// CAPTURED jobId only: the storageState account is shared with other specs.
const RUN_ID = `e2e-sunburst-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

// Synthetic 320×240 JPEG whose EXIF carries Make, Model and a GPS IFD
// (fixtures/README.md). Forwarding its original bytes would leak the location.
const FIXTURE_PATH = "tests/e2e/fixtures/exif-gps.jpg";

// The copy the user sees, from src/lib/enhance-strings.ts (STRINGS.generative).
const CONSENT = "Send this photo to OpenAI for a generative edit. I'll be asked again for each new photo.";
const WARNING =
  "Cloud AI may redraw faces, change or invent text, add or remove details, and shift colours. Compare with your original before downloading.";

/** The `cloud_paths` columns `update_cloud_path` writes, read to restore them exactly. */
interface PathRow {
  id: string;
  enabled: boolean;
  is_active: boolean;
  daily_cap: number | null;
  monthly_cap: number | null;
  daily_budget_usd: number | null;
  monthly_budget_usd: number | null;
  est_cost_usd: number;
  revision: number;
}

function adminClient() {
  return sharedAdminClient(SPEC);
}

async function readPaths(): Promise<PathRow[]> {
  const { data, error } = await adminClient()
    .from("cloud_paths")
    .select(
      "id, enabled, is_active, daily_cap, monthly_cap, daily_budget_usd, monthly_budget_usd, est_cost_usd, revision",
    )
    .overrideTypes<PathRow[], { merge: false }>();
  if (error) throw new Error(`${SPEC} setup: reading cloud_paths failed: ${error.message}`);
  return data;
}

/** One write through the admin panel's own guarded function, at the row's current revision. */
async function updatePath(
  id: string,
  values: Omit<PathRow, "id" | "is_active" | "revision">,
  activate: boolean,
): Promise<void> {
  const current = (await readPaths()).find((p) => p.id === id);
  if (!current) throw new Error(`${SPEC} setup: no cloud_paths row "${id}"`);
  const { data, error } = (await adminClient().rpc("update_cloud_path", {
    p_path_id: id,
    p_admin: null,
    p_enabled: values.enabled,
    p_activate: activate,
    p_daily_cap: values.daily_cap,
    p_monthly_cap: values.monthly_cap,
    p_daily_budget_usd: values.daily_budget_usd,
    p_monthly_budget_usd: values.monthly_budget_usd,
    p_est_cost_usd: values.est_cost_usd,
    p_expected_revision: current.revision,
  })) as { data: string | null; error: { message: string } | null };
  if (error || data !== "updated") {
    throw new Error(`${SPEC}: update_cloud_path(${id}) returned ${JSON.stringify({ data, error })}`);
  }
}

test.describe("Risk #1 (sync path) + consent: a consented Sunburst edit renders its result, and no EXIF leaves the browser", () => {
  // Before any test here can submit: refuse a stack whose Vault could dispatch a job
  // to a paid provider (helpers/dispatch-preflight.ts; tests/e2e/RULES.md).
  test.beforeAll(() => assertDispatchInert(SPEC));

  let jobId: string | null = null;
  let stub: OpenAiStub | null = null;
  let originalPaths: PathRow[] | null = null;

  // Cleanup — stop the stub, delete exactly the captured job row and its
  // storage prefix, then put every cloud path back as it was: the originally
  // active one is re-activated first (so no other path is left active), then
  // the rest are rewritten with their original values.
  test.afterEach(async () => {
    if (stub) {
      await stub.close();
      stub = null;
    }
    const admin = adminClient();
    if (jobId) {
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
    if (originalPaths) {
      const ordered = [...originalPaths].sort((a, b) => Number(b.is_active) - Number(a.is_active));
      for (const path of ordered) await updatePath(path.id, path, path.is_active);
      originalPaths = null;
    }
  });

  test("Sunburst active → Process stays disabled until the OpenAI consent is ticked → /start makes one edit call → the result renders with the warning beside Download, and the image sent carries no EXIF", async ({
    page,
    request,
  }) => {
    const { url: supabaseUrl, serviceRole } = supabaseEnv(SPEC);
    const functionUrl = `${supabaseUrl}/functions/v1/enhance`;
    const webhookSecret = readServeEnv("DB_WEBHOOK_SECRET");
    try {
      // Any response counts — the router's 404 for a bare GET IS the ready signal.
      await request.get(functionUrl);
    } catch {
      throw new Error(
        `${SPEC} setup: Edge Function unreachable at ${functionUrl} — start it with: ` +
          "npx supabase functions serve enhance --env-file supabase/functions/.env",
      );
    }

    // The fixture must really carry EXIF, or the no-EXIF assertion below proves nothing.
    const jpgBytes = readFileSync(FIXTURE_PATH);
    if (stripApp1Segments(jpgBytes).length === jpgBytes.length) {
      throw new Error(
        `${SPEC} setup: ${FIXTURE_PATH} has no APP1 (EXIF) segment — regenerate it (fixtures/README.md).`,
      );
    }

    // Activate Sunburst BEFORE the page renders — the page reads the active path
    // per request. No path caps or budgets, so earlier runs cannot decline it.
    // Start only from the seeded baseline (Bread active, Sunburst inactive): a
    // run killed before its cleanup leaves Sunburst active, and saving THAT as
    // "original" would make every later run restore the broken state while the
    // Bread specs fail on locators that never say why.
    const before = await readPaths();
    const sunburst = before.find((p) => p.id === "sunburst");
    if (!sunburst) throw new Error(`${SPEC} setup: the sunburst path row is missing — run npx supabase db reset.`);
    if (!before.some((p) => p.id === "bread" && p.is_active) || sunburst.is_active) {
      throw new Error(
        `${SPEC} setup: the local cloud paths are not at the baseline (Bread active, Sunburst inactive): ` +
          `${JSON.stringify(before.map((p) => ({ id: p.id, enabled: p.enabled, is_active: p.is_active })))}. ` +
          "An earlier run was probably killed before its cleanup. Re-activate Bread in /admin/cloud " +
          "(and disable Sunburst), or run npx supabase db reset and the unpause in tests/README.md.",
      );
    }
    originalPaths = before;
    await updatePath(
      "sunburst",
      {
        enabled: true,
        daily_cap: null,
        monthly_cap: null,
        daily_budget_usd: null,
        monthly_budget_usd: null,
        est_cost_usd: sunburst.est_cost_usd,
      },
      true,
    );

    // Warm Realtime before the browser subscribes (helpers/realtime-ready.ts),
    // and have "OpenAI" listening before anything can call it.
    await ensureRealtimeReady({ url: supabaseUrl, key: serviceRole });
    stub = await serveOpenAiStub();

    // ——— The REAL flow: what a signed-in user does ———
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "Fix your night photos" })).toBeVisible();

    // Retry the upload until the hydrated island reacts — state, not time.
    await expect(async () => {
      await page.getByLabel("Upload an image").setInputFiles({
        name: `${RUN_ID}.jpg`,
        mimeType: "image/jpeg",
        buffer: jpgBytes,
      });
      await expect(page.getByRole("button", { name: "Enhance" })).toBeVisible({ timeout: 1500 });
    }).toPass({ timeout: 15_000 });

    const engines = page.getByRole("group", { name: "Processing engine" });
    await engines.getByRole("button", { name: "Cloud AI" }).click();
    // The path's label sits beside the button, outside its accessible name.
    await expect(engines.getByText("Generative edit")).toBeVisible();

    // The consent gate: no processing until the user agrees to send the photo to OpenAI.
    const process = page.getByRole("button", { name: "Process with Cloud AI" });
    const consent = page.getByRole("checkbox", { name: CONSENT });
    await expect(consent).not.toBeChecked();
    await expect(process).toBeDisabled();
    await consent.check();
    await expect(process).toBeEnabled();

    const createJobResponse = page.waitForResponse(
      (r) => r.url().includes("/api/enhance/cloud/create-job") && r.request().method() === "POST",
    );
    await process.click();
    const createJob = await createJobResponse;
    await expectOkResponse(createJob, "create-job");
    jobId = ((await createJob.json()) as { jobId: string }).jobId;
    // The page asked for the path the user saw.
    expect((createJob.request().postDataJSON() as { pathId?: string }).pathId).toBe("sunburst");
    // The waiting branch: the source PUT landed and the job's subscription is mounted.
    await expect(page.getByText("Enhancing in the cloud…")).toBeVisible();

    // ——— Stand in for the DB trigger: POST /start as pg_net would ———
    const start = await request.post(`${functionUrl}/start`, {
      headers: { Authorization: `Bearer ${webhookSecret}` },
      data: { jobId },
    });
    if (start.status() !== 202) {
      throw new Error(
        `${SPEC} setup: /start answered HTTP ${String(start.status())} (${await start.text()}), not 202. ` +
          "Likely causes: the serve env lacks CLOUD_PIPELINE_ENABLED=true (a 200 'skipped'), its DB_WEBHOOK_SECRET " +
          "differs from this run's (401), or OPENAI_API_KEY / E2E_OPENAI_BASE_URL is missing or refused (the job fails pre-claim).",
      );
    }

    // Harness sanity (admin, never a business assertion): `/start` runs the
    // provider inside waitUntil after its 202, so wait for the row to leave
    // queued/processing, and name the Edge-side failure if it did not succeed.
    const admin = adminClient();
    const readRow = async () =>
      (
        await admin
          .from("jobs")
          .select("status, error_code, error_message")
          .eq("id", jobId ?? "")
          .maybeSingle<{ status: string; error_code: string | null; error_message: string | null }>()
      ).data;
    await expect.poll(async () => (await readRow())?.status, { timeout: 30_000 }).toMatch(/^(succeeded|failed)$/);
    const terminal = await readRow();
    if (terminal?.status !== "succeeded") {
      throw new Error(
        `${SPEC} setup: the Sunburst job did not succeed (row: ${JSON.stringify(terminal)}). ` +
          "Check the functions-serve log; the OpenAI stub received " +
          `${String(stub.edits.length)} call(s).`,
      );
    }

    // ——— The business assertions, with no reload since submit ———
    await expect(
      page.getByRole("slider", { name: "Before and after comparison — drag or use arrow keys to compare" }),
    ).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole("button", { name: "Download" })).toBeVisible();
    await expect(page.getByText(WARNING, { exact: true })).toBeVisible();
    await expect(page.getByText("Enhancing in the cloud…")).not.toBeVisible();

    // Exactly one billable call, and what left the browser carried no EXIF/GPS:
    // a redrawn JPEG with no APP1 segment, not the original bytes.
    expect(stub.edits).toHaveLength(1);
    const sent = stub.edits[0].imageBytes;
    expect(sent.subarray(0, 2).toString("hex"), "the image part is a JPEG").toBe("ffd8");
    expect(stripApp1Segments(sent).length, "the image part has no APP1 (EXIF/GPS) segment").toBe(sent.length);
    expect(sent.equals(jpgBytes), "the image part is the redraw, not the original upload").toBe(false);
  });
});
