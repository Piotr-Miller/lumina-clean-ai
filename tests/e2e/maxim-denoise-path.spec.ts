/**
 * maxim-denoise-path.spec.ts
 *
 * change: context/changes/maxim-cloud-path/plan.md, Phase 6
 * risk: context/foundation/test-plan.md §2 Risk #1 (happy half, on the MAXIM
 *       async path), plus the risk Phase 6 of change `maxim-cloud-path` names:
 *       on the MAXIM path the photo must leave the browser as an EXIF-free PNG
 *       of at most 1536 px, and its result must render brightened by the
 *       browser's gamma, re-brightening on the slider without a new job. One
 *       flow: with the `maxim` path active, a signed-in user submits a 2048 px
 *       JPEG carrying GPS EXIF; the signed PUT carries a 1536×1152 PNG with no
 *       metadata; a stubbed MAXIM completion renders brighter than the raw
 *       output; moving the brightness slider re-renders it, and the whole
 *       session made exactly one create-job request.
 * seed: tests/e2e/seed.spec.ts
 *
 * Stub boundary: Replicate's MAXIM — the only paid, non-deterministic external —
 * is replaced at the network layer by a svix-SIGNED `/callback` POST
 * (helpers/replicate-stub.ts) whose `output` is a dark PNG served by the
 * one-shot fixture server (helpers/fixture-server.ts, fixed port 8787). The DB
 * trigger is a no-op without Vault secrets (the local/CI default), so the job
 * stays `queued` until this spec flips it to `processing` itself, as the
 * north-star spec does. Everything else stays REAL: session auth
 * (storageState), the server-rendered active path, the browser's Lanczos
 * redraw and PNG encode, the create-job API and its admission write, the
 * signed PUT, the Edge Function's signature check and result upload, the
 * Realtime push, and the browser's gamma render in the slider.
 *
 * Preconditions (hard-fail loudly, never silently skip — tests/env.ts
 * convention):
 *   - local stack + app (Playwright's webServer); SUPABASE_URL +
 *     SUPABASE_SERVICE_ROLE_KEY exported; the stack unpaused as
 *     tests/README.md describes;
 *   - the enhance function served with the seam env:
 *       npx supabase functions serve enhance --env-file supabase/functions/.env
 *     where the file carries REPLICATE_WEBHOOK_SIGNING_SECRET and
 *     E2E_ALLOWED_OUTPUT_ORIGIN=http://host.docker.internal:8787 (read at
 *     serve STARTUP — restart after edits). ⚠️ Never set it in production.
 *   - this spec runs in its own `cloud-maxim` project, after every other
 *     browser spec (playwright.config.ts): it switches the active Cloud AI
 *     path, which the page reads per request, and it holds port 8787.
 *
 * The admin (service-role) client is used ONLY for setup, cleanup and harness
 * sanity — every business assertion is on the rendered UI or on the bytes the
 * browser sent.
 */
import { test, expect, type Page, type Request } from "@playwright/test";
import { readFileSync } from "node:fs";
import { MAXIM_VERSION } from "../../src/lib/services/maxim";
import { adminClient as sharedAdminClient, supabaseEnv } from "./helpers/env";
import { assertDispatchInert } from "./helpers/dispatch-preflight";
import { expectOkResponse } from "./helpers/expect-response";
import { serveFixture, type FixtureServer } from "./helpers/fixture-server";
import { ensureRealtimeReady } from "./helpers/realtime-ready";
import { callbackBody, flipToProcessing, resolveSigningSecret, signCallback } from "./helpers/replicate-stub";

const SPEC = "maxim-denoise-path.spec.ts";

// The Lanczos redraw of a 3 MP photo, Realtime warmup and the gamma renders; locally ~15 s.
test.setTimeout(90_000);

// Unique run marker for the upload name. The job row is correlated by the
// CAPTURED jobId only: the storageState account is shared with other specs.
const RUN_ID = `e2e-maxim-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

// Synthetic, dark 2048×1536 JPEG whose EXIF carries Make, Model and a GPS IFD
// (fixtures/README.md). Its long edge is over 1536, so the redraw must shrink it.
const UPLOAD_PATH = "tests/e2e/fixtures/maxim-exif-gps-2048.jpg";
// Synthetic, dark 384×288 PNG standing in for MAXIM's raw output.
const OUTPUT_PATH = "tests/e2e/fixtures/maxim-output-dark.png";
// What the redraw must produce for a 2048×1536 source (plan.md Definitions, "MAXIM upload size").
const EXPECTED_UPLOAD = { width: 1536, height: 1152 };
// The PNG chunks that carry only the image; every other chunk type is metadata.
const CRITICAL_PNG_CHUNKS = ["IHDR", "PLTE", "IDAT", "IEND"];

const COMPARISON = "Before and after comparison — drag or use arrow keys to compare";
const ENHANCED = "Your photo — enhanced";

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

/** A PNG's chunk types in order, and its IHDR size. Throws on anything that is not a PNG. */
function readPng(bytes: Buffer): { width: number; height: number; chunks: string[] } {
  const signature = "89504e470d0a1a0a";
  if (bytes.subarray(0, 8).toString("hex") !== signature) {
    throw new Error(`not a PNG: starts ${bytes.subarray(0, 8).toString("hex")}`);
  }
  const chunks: string[] = [];
  let offset = 8;
  while (offset + 8 <= bytes.length) {
    const length = bytes.readUInt32BE(offset);
    chunks.push(bytes.subarray(offset + 4, offset + 8).toString("latin1"));
    offset += 12 + length;
  }
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20), chunks };
}

/** Mean Rec.601 luma (0–255) of an image URL, decoded by the page's own browser. */
function meanLuma(page: Page, src: string): Promise<number> {
  return page.evaluate(async (url) => {
    const img = new Image();
    // A raw result is the storage bucket's signed URL: without CORS mode its pixels taint the canvas.
    img.crossOrigin = "anonymous";
    img.src = url;
    await img.decode();
    const canvas = document.createElement("canvas");
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("no 2d context");
    ctx.drawImage(img, 0, 0);
    const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
    let sum = 0;
    for (let i = 0; i < data.length; i += 4) sum += 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    return sum / (data.length / 4);
  }, src);
}

test.describe("MAXIM path: an EXIF-free PNG of at most 1536 px leaves the browser, and the result renders brightened, re-brightening without a new job", () => {
  // Before any test here can submit: refuse a stack whose Vault could dispatch a job
  // to a paid provider (helpers/dispatch-preflight.ts; tests/e2e/RULES.md).
  test.beforeAll(() => assertDispatchInert(SPEC));

  let jobId: string | null = null;
  let fixture: FixtureServer | null = null;
  let originalPaths: PathRow[] | null = null;

  // Cleanup — close the fixture server, delete exactly the captured job row and
  // its storage prefix, then put every cloud path back as it was: the
  // originally active one is re-activated first (so no other path is left
  // active), then the rest are rewritten with their original values.
  test.afterEach(async () => {
    if (fixture) {
      await fixture.close();
      fixture = null;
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

  test("MAXIM active → a 2048 px JPEG with GPS EXIF is sent as a metadata-free 1536×1152 PNG → the stubbed result renders brighter than MAXIM's output → the brightness slider re-renders it with no second create-job", async ({
    page,
    request,
  }) => {
    const admin = adminClient();
    const { url: supabaseUrl, serviceRole } = supabaseEnv(SPEC);
    const functionUrl = `${supabaseUrl}/functions/v1/enhance`;
    const secret = resolveSigningSecret();
    try {
      // Any response counts — the router's 404 for a bare GET IS the ready signal.
      await request.get(functionUrl);
    } catch {
      throw new Error(
        `${SPEC} setup: Edge Function unreachable at ${functionUrl} — start it with: ` +
          "npx supabase functions serve enhance --env-file supabase/functions/.env " +
          "(env must include E2E_ALLOWED_OUTPUT_ORIGIN=http://host.docker.internal:8787).",
      );
    }

    // Activate MAXIM BEFORE the page renders — the page reads the active path
    // per request. No path caps or budgets, so earlier runs cannot decline it.
    // Start only from the seeded baseline (Bread active, MAXIM inactive): a run
    // killed before its cleanup leaves MAXIM active, and saving THAT as
    // "original" would make every later run restore the broken state.
    const before = await readPaths();
    const maxim = before.find((p) => p.id === "maxim");
    if (!maxim) throw new Error(`${SPEC} setup: the maxim path row is missing — run npx supabase db reset.`);
    if (!before.some((p) => p.id === "bread" && p.is_active) || maxim.is_active) {
      throw new Error(
        `${SPEC} setup: the local cloud paths are not at the baseline (Bread active, MAXIM inactive): ` +
          `${JSON.stringify(before.map((p) => ({ id: p.id, enabled: p.enabled, is_active: p.is_active })))}. ` +
          "An earlier run was probably killed before its cleanup. Re-activate Bread in /admin/cloud " +
          "(and disable MAXIM), or run npx supabase db reset and the unpause in tests/README.md.",
      );
    }
    originalPaths = before;
    await updatePath(
      "maxim",
      {
        enabled: true,
        daily_cap: null,
        monthly_cap: null,
        daily_budget_usd: null,
        monthly_budget_usd: null,
        est_cost_usd: maxim.est_cost_usd,
      },
      true,
    );

    // Warm Realtime before the browser subscribes (helpers/realtime-ready.ts).
    await ensureRealtimeReady({ url: supabaseUrl, key: serviceRole });

    // Every create-job request the page makes, from load to the end of the test.
    const createJobs: Request[] = [];
    page.on("request", (r) => {
      if (r.url().includes("/api/enhance/cloud/create-job") && r.method() === "POST") createJobs.push(r);
    });

    // ——— The REAL flow: what a signed-in user does ———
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

    // Arm both captures BEFORE clicking: the create-job response's jobId is the
    // correlation key, and the signed PUT's body is the evidence of what left the browser.
    const createJobResponse = page.waitForResponse(
      (r) => r.url().includes("/api/enhance/cloud/create-job") && r.request().method() === "POST",
    );
    // The PUT's body is a Blob, which the request event does not expose; the route
    // reads it and passes the request on unchanged.
    const put: { body: Buffer | null; contentType?: string } = { body: null };
    await page.route("**/storage/v1/object/upload/sign/**", async (route) => {
      if (route.request().method() === "PUT") {
        put.body = route.request().postDataBuffer();
        put.contentType = route.request().headers()["content-type"];
      }
      await route.continue();
    });
    await page.getByRole("button", { name: "Process with Cloud AI" }).click();
    const createJob = await createJobResponse;
    await expectOkResponse(createJob, "create-job");
    jobId = ((await createJob.json()) as { jobId: string }).jobId;
    // The page asked for the path the user saw, and sent no Bread params: MAXIM's gamma is applied in the browser.
    const createBody = createJob.request().postDataJSON() as Record<string, unknown>;
    expect(createBody.pathId).toBe("maxim");
    expect(createBody, "a MAXIM create-job carries no gamma").not.toHaveProperty("gamma");
    expect(createBody, "a MAXIM create-job carries no strength").not.toHaveProperty("strength");
    // The waiting branch: the source PUT landed and the job's subscription is mounted.
    await expect(page.getByText("Enhancing in the cloud…")).toBeVisible();

    // What left the browser: a PNG at Bread's size with no metadata, not the original JPEG.
    const sent = put.body;
    if (!sent) throw new Error(`${SPEC}: the signed PUT carried no body Playwright could read`);
    expect(put.contentType).toBe("image/png");
    const png = readPng(sent);
    expect({ width: png.width, height: png.height }, "the upload is the long-edge-1536 redraw").toEqual(
      EXPECTED_UPLOAD,
    );
    // Only the critical chunks: no eXIf, no text, no time, no colour profile — nothing
    // beyond the pixels themselves leaves the browser.
    const ancillary = png.chunks.filter((c) => !CRITICAL_PNG_CHUNKS.includes(c));
    expect(ancillary, "the upload carries no metadata chunks").toEqual([]);
    expect(sent.includes(Buffer.from("LuminaClean E2E")), "the upload carries none of the EXIF Make").toBe(false);

    // ——— Stand in for MAXIM on Replicate (the DB webhook stays unwired) ———
    const predictionId = await flipToProcessing(admin, jobId, undefined, MAXIM_VERSION);
    fixture = await serveFixture({ filePath: OUTPUT_PATH, contentType: "image/png", routePath: "/output.png" });
    const body = callbackBody({ predictionId, status: "succeeded", output: fixture.url });
    const signed = signCallback({ secret, body });
    const callback = await request.post(`${functionUrl}/callback?jobId=${jobId}`, {
      headers: signed.headers,
      data: signed.rawBody,
    });
    if (callback.status() !== 200) {
      throw new Error(
        `${SPEC} setup: signed callback rejected (HTTP ${String(callback.status())}): ${await callback.text()} — ` +
          "likely REPLICATE_WEBHOOK_SIGNING_SECRET mismatch between this run and the serving env.",
      );
    }
    // Harness sanity (admin, never a business assertion): /callback answers 200
    // even when it could not materialize the result.
    const { data: terminal } = await admin
      .from("jobs")
      .select("status, error_code, error_message")
      .eq("id", jobId)
      .maybeSingle<{ status: string; error_code: string | null; error_message: string | null }>();
    if (terminal?.status !== "succeeded") {
      throw new Error(
        `${SPEC} setup: callback accepted but the row did not reach 'succeeded' (row: ${JSON.stringify(terminal)}). ` +
          "Likely causes: the serving env lacks E2E_ALLOWED_OUTPUT_ORIGIN (read at serve startup), or the " +
          "fixture server is unreachable from the edge container (host.docker.internal).",
      );
    }

    // ——— The result renders brightened, with no reload since submit ———
    await expect(page.getByRole("slider", { name: COMPARISON })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole("button", { name: "Download" })).toBeVisible();
    await expect(page.getByText("Enhancing in the cloud…")).not.toBeVisible();
    const enhanced = page.getByRole("img", { name: ENHANCED });
    const firstSrc = await enhanced.getAttribute("src");
    if (!firstSrc) throw new Error(`${SPEC}: the enhanced image has no src`);
    const rawLuma = await meanLuma(page, `data:image/png;base64,${readFileSync(OUTPUT_PATH).toString("base64")}`);
    const firstLuma = await meanLuma(page, firstSrc);
    // Auto's gamma on this dark photo lifts the shadows well past the raw output.
    expect(
      firstLuma,
      `the shown result (luma ${firstLuma.toFixed(1)}) is brighter than MAXIM's output (${rawLuma.toFixed(1)})`,
    ).toBeGreaterThan(rawLuma + 10);

    // ——— Live re-tune: the slider re-renders the cached result, with no request ———
    const brightness = page.getByRole("slider", { name: "Brightness (gamma)" });
    await brightness.focus();
    await brightness.press("Home");
    await expect(enhanced).not.toHaveAttribute("src", firstSrc);
    const retunedSrc = await enhanced.getAttribute("src");
    if (!retunedSrc) throw new Error(`${SPEC}: the re-tuned image has no src`);
    const retunedLuma = await meanLuma(page, retunedSrc);
    expect(
      retunedLuma,
      `the re-tuned result (luma ${retunedLuma.toFixed(1)}) is darker than the Auto one (${firstLuma.toFixed(1)})`,
    ).toBeLessThan(firstLuma - 10);
    expect(createJobs, "the whole session made exactly one create-job request").toHaveLength(1);
  });
});
