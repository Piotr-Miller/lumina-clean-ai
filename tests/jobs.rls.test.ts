import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createClient as createSupabaseClient, type SupabaseClient } from "@supabase/supabase-js";
import {
  claimJobForProcessing,
  createPhotoJob,
  markJobFailed,
  markJobSucceeded,
  recordJobPrediction,
  sweepAbandonedSourcesGlobally,
} from "@/lib/services/photo-job.service";
import { BREAD_VERSION } from "@/lib/services/bread";
import { JOB_FAILURE_RECORD } from "@/lib/services/job-failure";
import { failTimedOutJobResponse } from "@/lib/services/timeout.handler";
import { cancelCloudJobResponse } from "@/lib/services/cancel.handler";
import { createCloudJobResponse } from "@/lib/services/cloud-create-job.handler";
import {
  loadCloudAdminState,
  updateCloudPathResponse,
  updateCloudSettingsResponse,
} from "@/lib/services/cloud-admin.handler";
import { parseAdminIds } from "@/lib/admin-access";
import { readCloudPathForPage } from "@/lib/services/cloud-path.service";
import type { CloudAdminState, CreatePhotoJobCommand, CreatePhotoJobResponse, JobErrorCode } from "@/types";
import { supabaseAdmin, supabaseAnonKey, supabaseCli, supabaseUrl, supabaseWorkdir } from "./env";
import { createTestUser, deleteTestUser, type TestUser } from "./helpers/test-users";

const execFileAsync = promisify(execFile);

/**
 * The ONE transient failure this suite tolerates, matched narrowly on purpose.
 *
 * Against the ephemeral local stack, an admin insert occasionally comes back as
 * a Kong/PostgREST 502 — `An invalid response was received from the upstream
 * server` — which false-fails the whole suite from its own DATA SETUP rather
 * than from anything the app did (issue #19, first seen run 27338381004 on a
 * docs-only PR; 112/113 passed and it did not recur on re-run).
 *
 * Matched on the gateway's exact wording rather than "any error", because a
 * retry that swallows real errors is how a genuine regression gets masked — a
 * unique-violation or an RLS denial must still fail instantly and loudly. If a
 * new transient shape appears, it fails loudly too, and we learn its signature
 * instead of having it silently absorbed.
 */
const GATEWAY_502 = /invalid response was received from the upstream server/i;

const isTransientGatewayError = (error: { message?: string } | null): boolean =>
  error !== null && typeof error.message === "string" && GATEWAY_502.test(error.message);

/**
 * Run a SETUP operation, retrying only the gateway flake above.
 *
 * Scoped to setup deliberately: assertions about application behaviour stay
 * strict and single-shot. Three attempts with a short linear backoff — the
 * observed failure is a momentary gateway hiccup, not a cold start, so a long
 * backoff would only slow the suite.
 */
async function withGatewayRetry<T extends { error: { message?: string } | null }>(
  // PromiseLike, not Promise: supabase-js returns a PostgrestFilterBuilder,
  // which is a thenable rather than a real Promise, so requiring Promise here
  // rejects every call site.
  op: () => PromiseLike<T>,
  attempts = 3,
): Promise<T> {
  let result = await op();
  for (let attempt = 1; attempt < attempts && isTransientGatewayError(result.error); attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 100 * attempt));
    result = await op();
  }
  return result;
}

/**
 * A minimal but real JPG payload (SOI + APP0 + EOI). Enough bytes that
 * Storage accepts the upload as a real object; not a parseable image.
 */
function tinyJpegPayload(): Uint8Array {
  return new Uint8Array([
    0xff,
    0xd8, // SOI
    0xff,
    0xe0,
    0x00,
    0x10,
    0x4a,
    0x46,
    0x49,
    0x46,
    0x00,
    0x01,
    0x01,
    0x00,
    0x00,
    0x01,
    0x00,
    0x01,
    0x00,
    0x00, // APP0
    0xff,
    0xd9, // EOI
  ]);
}

const PHOTOS_BUCKET = "photos";

/** int4 maximum: the `p_env_cap` a caller sends when no env override is configured. */
const INT4_MAX = 2147483647;

/** The admission lock key every admission and path edit takes (migration 20260828120000). */
const ADMISSION_LOCK_KEY = 20260828140191n;

// ---------------------------------------------------------------------------
// Cloud AI policy fixtures
// ---------------------------------------------------------------------------
//
// Since change `cloud-ai-paths-admin` the caps live in the database
// (`cloud_settings`, `cloud_paths`), and the migration seeds them PAUSED. Every
// test in this file therefore starts from a known policy baseline — unpaused,
// Bread enabled and active, count caps far above anything a run creates, no
// money budgets — so a test about something else is never declined. A test
// about a limit overrides only the values it needs; the next `beforeEach` puts
// the baseline back, and `afterAll` restores the migration's seed so a later
// suite on the same stack meets the same state a fresh reset leaves.
//
// The job counts are GLOBAL (every user, every path), so a limit test derives
// its cap from a freshly measured baseline (`readUsage`) rather than writing an
// absolute — the same baseline-delta technique the S-16 tests used.

const BASELINE_SETTINGS = {
  paused: false,
  global_daily_cap: 1_000_000,
  global_monthly_cap: 1_000_000,
  global_daily_budget_usd: null,
  global_monthly_budget_usd: null,
  admin_test_path_id: null,
} as const;

/** The migrations' seed (20261127120000, 20261223120000): paused, 3 a day, 90 a month, no budgets, no admin test path. */
const SEED_SETTINGS = {
  paused: true,
  global_daily_cap: 3,
  global_monthly_cap: 90,
  global_daily_budget_usd: null,
  global_monthly_budget_usd: null,
  admin_test_path_id: null,
} as const;

/** Bread as the migration seeds it, which is also the baseline every test starts from. */
const BREAD_BASELINE = {
  enabled: true,
  is_active: true,
  daily_cap: null,
  monthly_cap: null,
  daily_budget_usd: null,
  monthly_budget_usd: null,
  est_cost_usd: 0.0011,
} as const;

async function setSettings(patch: Record<string, unknown>): Promise<void> {
  const { data, error } = await withGatewayRetry(() =>
    supabaseAdmin.from("cloud_settings").update(patch).eq("id", true).select("id"),
  );
  if (error) throw new Error(`setSettings(${JSON.stringify(patch)}): ${error.message}`);
  // An update that matched nothing is not a success: every later admission
  // would read `paused` and fail far from the cause.
  if (data.length !== 1) {
    throw new Error("setSettings: the cloud_settings row is missing on this stack — run `npx supabase db reset`");
  }
}

async function setPath(id: string, patch: Record<string, unknown>): Promise<void> {
  const { data, error } = await withGatewayRetry(() =>
    supabaseAdmin.from("cloud_paths").update(patch).eq("id", id).select("id"),
  );
  if (error) throw new Error(`setPath(${id}, ${JSON.stringify(patch)}): ${error.message}`);
  if (data.length !== 1) throw new Error(`setPath: no cloud_paths row with id ${id} on this stack`);
}

/** Sunburst as migration 20261205120000 seeds it: disabled, inactive, $0.21, 3/day, 30/month. */
const SUNBURST_SEED = {
  provider: "openai",
  enabled: false,
  is_active: false,
  daily_cap: 3,
  monthly_cap: 30,
  daily_budget_usd: null,
  monthly_budget_usd: null,
  est_cost_usd: 0.21,
} as const;

/** MAXIM as migration 20261222120000 seeds it: disabled, inactive, $0.02, 3/day, 30/month. */
const MAXIM_SEED = {
  provider: "replicate-maxim",
  enabled: false,
  is_active: false,
  daily_cap: 3,
  monthly_cap: 30,
  daily_budget_usd: null,
  monthly_budget_usd: null,
  est_cost_usd: 0.02,
} as const;

/** Put Bread back as the one active path and Sunburst and MAXIM back to their seeds, with the given settings. */
async function applyPolicy(settings: Record<string, unknown>): Promise<void> {
  // Any other path loses the active flag first: the partial unique index allows one.
  const { error } = await withGatewayRetry(() =>
    supabaseAdmin.from("cloud_paths").update({ is_active: false }).neq("id", "bread").eq("is_active", true),
  );
  if (error) throw new Error(`applyPolicy: clearing other active paths: ${error.message}`);
  await setPath("sunburst", SUNBURST_SEED);
  await setPath("maxim", MAXIM_SEED);
  await setPath("bread", BREAD_BASELINE);
  await setSettings(settings);
}

/**
 * Bread and Sunburst exactly as the migrations left them, read BEFORE the first
 * policy fixture writes to them: `applyPolicy` rewrites both rows, so a seed
 * test that read them later would assert the fixture, not the migration
 * (impl review phase 1, F1). Assumes a stack fresh from `supabase db reset`, or
 * one this file left behind (its `afterAll` restores the same seed).
 */
let migratedPaths: Record<string, unknown>[] = [];
/** The `maxim` row as migration 20261222120000 left it, read with `migratedPaths` and for the same reason. */
let migratedMaxim: Record<string, unknown> | null = null;

beforeAll(async () => {
  const { data, error } = await withGatewayRetry(() =>
    supabaseAdmin
      .from("cloud_paths")
      .select("id, label, provider, enabled, is_active, daily_cap, monthly_cap, est_cost_usd::text")
      .in("id", ["bread", "sunburst"])
      .order("id"),
  );
  if (error) throw new Error(`reading the migrated paths: ${error.message}`);
  migratedPaths = data;
  const maxim = await withGatewayRetry(() =>
    supabaseAdmin
      .from("cloud_paths")
      .select("id, label, provider, enabled, is_active, daily_cap, monthly_cap, est_cost_usd::text")
      .eq("id", "maxim")
      .maybeSingle(),
  );
  if (maxim.error) throw new Error(`reading the migrated maxim path: ${maxim.error.message}`);
  migratedMaxim = maxim.data;
});

beforeEach(async () => {
  await applyPolicy(BASELINE_SETTINGS);
});

afterAll(async () => {
  await applyPolicy(SEED_SETTINGS);
});

/**
 * Run ONE SQL statement as the database owner on the LOCAL stack, through the
 * pinned Supabase CLI (`supabase db query --local`). Used only for fixtures the
 * service role is deliberately not allowed to do — deleting the settings
 * singleton, inserting or deleting a path, holding the admission lock from a
 * separate transaction — on the ephemeral test database. tests/env.ts binds
 * the Data API to the same local stack. The CLI accepts one statement per call.
 */
async function privilegedQuery<T = Record<string, unknown>>(sql: string): Promise<T[]> {
  let stdout: string;
  try {
    ({ stdout } = await execFileAsync(process.execPath, [supabaseCli, "db", "query", "--local", "-o", "json", sql], {
      cwd: supabaseWorkdir,
      maxBuffer: 16 * 1024 * 1024,
    }));
  } catch (err) {
    const e = err as { stderr?: string; message?: string };
    // An empty stderr carries no diagnosis; fall back to the error's own message.
    const stderr = e.stderr?.trim() ?? "";
    throw new Error(`privilegedQuery failed for [${sql}]: ${stderr !== "" ? stderr : (e.message ?? String(err))}`);
  }
  // `-o json` has two shapes. A plain shell (CI) gets a bare array of rows. When
  // the CLI detects an AI agent in the environment it wraps them as
  // `{ boundary, rows, warning }`. Parse whichever bracket comes first.
  const candidates = [stdout.indexOf("["), stdout.indexOf("{")].filter((i) => i >= 0);
  if (candidates.length === 0) {
    // A data-changing statement prints its command tag (`DELETE 1`), not rows.
    if (/^(INSERT|UPDATE|DELETE)\b/m.test(stdout)) return [];
    throw new Error(`privilegedQuery: no JSON and no command tag in CLI output for [${sql}]: ${stdout}`);
  }
  const parsed = JSON.parse(stdout.slice(Math.min(...candidates))) as T[] | { rows?: T[] };
  return Array.isArray(parsed) ? parsed : (parsed.rows ?? []);
}

interface UsageWindow {
  jobs: number;
  /** Estimated USD, a decimal string with scale 4. */
  usd: string;
}

interface Usage {
  as_of: string;
  day_start: string;
  month_start: string;
  global: { day: UsageWindow; month: UsageWindow };
  paths: Record<string, { day: UsageWindow; month: UsageWindow }>;
}

/** Counted jobs and estimated USD at one database as-of timestamp (`read_cloud_usage`). */
async function readUsage(): Promise<Usage> {
  const { data, error } = (await supabaseAdmin.rpc("read_cloud_usage")) as {
    data: Usage | null;
    error: { message: string } | null;
  };
  if (error || !data) throw new Error(`read_cloud_usage: ${error?.message ?? "no data"}`);
  return data;
}

/** A scale-4 USD decimal string → integer ten-thousandths, so test arithmetic is exact. */
function usdUnits(usd: string): bigint {
  const [whole, frac = ""] = usd.split(".");
  return BigInt(whole) * 10_000n + BigInt((frac + "0000").slice(0, 4));
}

/** Integer ten-thousandths → a scale-4 USD decimal string (PostgREST accepts it for `numeric`). */
function usdString(units: bigint): string {
  const whole = units / 10_000n;
  const frac = (units % 10_000n).toString().padStart(4, "0");
  return `${whole}.${frac}`;
}

interface AdmitResult {
  data: string | null;
  error: { message: string } | null;
  jobId: string;
}

/**
 * Invoke the guarded write directly. `envCap` defaults to the int4 maximum (no
 * override); `null` is a first-class case — a null compared with `least()` or
 * `>=` never branches, so a fall-through would admit every request.
 */
async function admit(
  client: SupabaseClient,
  userId: string,
  opts: { envCap?: number | null; pathId?: string | null; jobId?: string } = {},
): Promise<AdmitResult> {
  const jobId = opts.jobId ?? crypto.randomUUID();
  const result = (await client.rpc("admit_cloud_job", {
    p_job_id: jobId,
    p_user_id: userId,
    p_source_path: `${userId}/${jobId}/source.jpg`,
    p_gamma: 1.4,
    p_strength: 0.15,
    p_path_id: opts.pathId ?? null,
    p_env_cap: opts.envCap === undefined ? INT4_MAX : opts.envCap,
  })) as { data: string | null; error: { message: string } | null };
  return { ...result, jobId };
}

async function jobExists(jobId: string): Promise<boolean> {
  const { count, error } = await supabaseAdmin
    .from("jobs")
    .select("id", { count: "exact", head: true })
    .eq("id", jobId);
  expect(error).toBeNull();
  return (count ?? 0) > 0;
}

/**
 * Direct admin insert of job rows with a controlled status / prediction id /
 * provider marker / created_at / path / estimate — bypasses storage and
 * admission so the counted-job predicate and the windows can be asserted in
 * isolation. `source_path` is NOT NULL, so a placeholder is supplied.
 * `providerCalledAt: true` stamps the neutral marker with the current time.
 */
async function seedJobs(
  userId: string,
  count: number,
  opts: {
    status?: "queued" | "processing" | "succeeded" | "failed";
    predictionId?: string | null;
    providerCalledAt?: string | true | null;
    createdAt?: string;
    pathId?: string;
    estCostUsd?: string;
  } = {},
): Promise<void> {
  const rows = Array.from({ length: count }, () => {
    const row: Record<string, unknown> = {
      user_id: userId,
      status: opts.status ?? "queued",
      source_path: `${userId}/seed/source.jpg`,
      replicate_prediction_id: opts.predictionId ?? null,
      provider_called_at: opts.providerCalledAt === true ? new Date().toISOString() : (opts.providerCalledAt ?? null),
    };
    if (opts.createdAt) row.created_at = opts.createdAt;
    if (opts.pathId) row.path_id = opts.pathId;
    if (opts.estCostUsd) row.est_cost_usd = opts.estCostUsd;
    return row;
  });
  const { error } = await withGatewayRetry(() => supabaseAdmin.from("jobs").insert(rows));
  expect(error).toBeNull();
}

/** The instant one millisecond before `iso`, for "just before the boundary" fixtures. */
function justBefore(iso: string): string {
  return new Date(new Date(iso).getTime() - 1).toISOString();
}

/**
 * Create a job through the full service for a test about something ELSE. Under
 * the baseline policy a decline can only mean the policy fixtures or
 * `admit_cloud_job` are broken on this stack — it is never the case under test —
 * so throwing here turns that into one clear failure naming the reason instead
 * of a `Cannot read properties` several lines later.
 */
async function createJobOrThrow(
  cmd: Omit<CreatePhotoJobCommand, "envCap" | "pathId" | "bypassPause" | "allowTestPath">,
): Promise<CreatePhotoJobResponse> {
  // Bread is the baseline active path; no test here exercises the bypass.
  const res = await createPhotoJob(supabaseAdmin, {
    ...cmd,
    envCap: INT4_MAX,
    pathId: "bread",
    bypassPause: false,
    allowTestPath: false,
  });
  if ("rejected" in res) {
    throw new Error(`createPhotoJob: declined (${res.rejected}) under the baseline policy — check the fixtures`);
  }
  return res;
}

describe("public.jobs RLS + photo-job service", () => {
  const created: TestUser[] = [];

  beforeEach(() => {
    created.length = 0;
  });

  afterEach(async () => {
    for (const u of created) {
      await deleteTestUser(u.id);
    }
  });

  async function makeUser(prefix?: string): Promise<TestUser> {
    const u = await createTestUser(prefix);
    created.push(u);
    return u;
  }

  it("user A cannot SELECT user B's job rows", async () => {
    const a = await makeUser("rls-a");
    const b = await makeUser("rls-b");

    // Admin inserts a row owned by user A.
    const { error: insertError } = await withGatewayRetry(() =>
      supabaseAdmin.from("jobs").insert({
        user_id: a.id,
        status: "queued",
        source_path: `${a.id}/fake-job/source.jpg`,
      }),
    );
    expect(insertError).toBeNull();

    // User B selects: should see zero rows (RLS scopes by auth.uid()).
    const { data: bRows, error: bError } = await b.client.from("jobs").select("*");
    expect(bError).toBeNull();
    expect(bRows).toEqual([]);

    // Sanity: user A sees their own row.
    const { data: aRows, error: aError } = await a.client.from("jobs").select("*");
    expect(aError).toBeNull();
    expect(aRows).toHaveLength(1);
  });

  it("anon cannot INSERT a job row", async () => {
    const anon = createSupabaseClient(supabaseUrl, supabaseAnonKey);
    const { error } = await anon.from("jobs").insert({
      user_id: "00000000-0000-0000-0000-000000000000",
      status: "queued",
      source_path: "anon/none.jpg",
    });
    // After the explicit revoke from anon, the grant layer denies before
    // RLS evaluates — Postgres returns SQLSTATE 42501 (insufficient_privilege).
    expect(error).not.toBeNull();
    expect(error?.code).toBe("42501");
  });

  it("authenticated users cannot INSERT job rows or forge server-owned telemetry", async () => {
    const user = await makeUser("insert-denied");
    const { error } = await user.client.from("jobs").insert({
      user_id: user.id,
      status: "queued",
      source_path: `${user.id}/forged/source.jpg`,
      model_version: "attacker-controlled",
    });

    expect(error).not.toBeNull();
    expect(error?.code).toBe("42501");
  });

  it("anon cannot read Storage objects", async () => {
    const user = await makeUser("storage-anon");

    // Admin uploads an object the anon then attempts to read.
    const sourcePath = `${user.id}/fake-job/source.jpg`;
    const { error: uploadError } = await supabaseAdmin.storage
      .from(PHOTOS_BUCKET)
      .upload(sourcePath, tinyJpegPayload(), { contentType: "image/jpeg" });
    expect(uploadError).toBeNull();

    const anon = createSupabaseClient(supabaseUrl, supabaseAnonKey);
    const { data, error } = await anon.storage.from(PHOTOS_BUCKET).download(sourcePath);
    expect(error).not.toBeNull();
    expect(data).toBeNull();
  });

  it("signed URL is one-shot", async () => {
    const user = await makeUser("oneshot");

    const sourcePath = `${user.id}/oneshot-job/source.jpg`;
    const { data: signed, error: signError } = await supabaseAdmin.storage
      .from(PHOTOS_BUCKET)
      .createSignedUploadUrl(sourcePath);
    expect(signError).toBeNull();
    if (!signed) throw new Error("createSignedUploadUrl returned no data");

    const payload = tinyJpegPayload();

    // First PUT succeeds.
    const firstPut = await fetch(signed.signedUrl, {
      method: "PUT",
      headers: { "Content-Type": "image/jpeg" },
      body: payload as BodyInit,
    });
    expect(firstPut.status).toBeGreaterThanOrEqual(200);
    expect(firstPut.status).toBeLessThan(300);

    // Second PUT with the same token fails.
    const secondPut = await fetch(signed.signedUrl, {
      method: "PUT",
      headers: { "Content-Type": "image/jpeg" },
      body: payload as BodyInit,
    });
    expect(secondPut.status).toBeGreaterThanOrEqual(400);
  });

  it("createPhotoJob inserts a queued row and a usable signed URL", async () => {
    const user = await makeUser("create");

    const res = await createJobOrThrow({
      userId: user.id,
      fileExtension: "jpg",
      mimeType: "image/jpeg",
    });

    expect(res.jobId).toMatch(/^[0-9a-f-]{36}$/);
    expect(res.sourcePath).toBe(`${user.id}/${res.jobId}/source.jpg`);
    expect(res.uploadToken).toBeTypeOf("string");

    // Row exists and is queued.
    const { data: row, error: readError } = await supabaseAdmin
      .from("jobs")
      .select("status, source_path")
      .eq("id", res.jobId)
      .single();
    expect(readError).toBeNull();
    expect(row?.status).toBe("queued");
    expect(row?.source_path).toBe(res.sourcePath);

    // Signed URL is actually usable.
    const put = await fetch(res.uploadUrl, {
      method: "PUT",
      headers: { "Content-Type": "image/jpeg" },
      body: tinyJpegPayload() as BodyInit,
    });
    expect(put.status).toBeGreaterThanOrEqual(200);
    expect(put.status).toBeLessThan(300);
  });

  it("createPhotoJob persists per-job Bread params; omitting them leaves the columns null (S-12)", async () => {
    const user = await makeUser("bread-params");

    // With params: the row carries the chosen gamma/strength.
    const withParams = await createJobOrThrow({
      userId: user.id,
      fileExtension: "jpg",
      mimeType: "image/jpeg",
      gamma: 1.1,
      strength: 0.05,
    });
    const { data: rowA, error: errA } = await supabaseAdmin
      .from("jobs")
      .select("gamma, strength")
      .eq("id", withParams.jobId)
      .single();
    expect(errA).toBeNull();
    expect(rowA?.gamma).toBe(1.1);
    expect(rowA?.strength).toBe(0.05);

    // Without params: the columns stay null (Edge Function falls back to defaults).
    const noParams = await createJobOrThrow({
      userId: user.id,
      fileExtension: "jpg",
      mimeType: "image/jpeg",
    });
    const { data: rowB, error: errB } = await supabaseAdmin
      .from("jobs")
      .select("gamma, strength")
      .eq("id", noParams.jobId)
      .single();
    expect(errB).toBeNull();
    expect(rowB?.gamma).toBeNull();
    expect(rowB?.strength).toBeNull();
  });

  it("markJobSucceeded updates the row and deletes the source object", async () => {
    const user = await makeUser("succeed");

    // Set up: create the job and upload the source via the helper's URL.
    const created = await createJobOrThrow({
      userId: user.id,
      fileExtension: "jpg",
      mimeType: "image/jpeg",
    });
    const put = await fetch(created.uploadUrl, {
      method: "PUT",
      headers: { "Content-Type": "image/jpeg" },
      body: tinyJpegPayload() as BodyInit,
    });
    expect(put.status).toBeGreaterThanOrEqual(200);
    expect(put.status).toBeLessThan(300);

    // Confirm the source object exists before markJobSucceeded.
    const { data: before } = await supabaseAdmin.storage.from(PHOTOS_BUCKET).list(`${user.id}/${created.jobId}`);
    expect(before?.some((f) => f.name === "source.jpg")).toBe(true);

    // markJobSucceeded is status-guarded (F9): it only flips a live `processing`
    // row, so use the same claim + provider-metadata sequence as /start.
    const claimed = await claimJobForProcessing(supabaseAdmin, created.jobId);
    expect(claimed?.id).toBe(created.jobId);
    const recorded = await recordJobPrediction(supabaseAdmin, {
      jobId: created.jobId,
      replicatePredictionId: "test-prediction-id",
      modelVersion: BREAD_VERSION,
    });
    expect(recorded).toBe(true);

    // Act.
    const resultPath = `${user.id}/${created.jobId}/result.jpg`;
    const flipped = await markJobSucceeded(supabaseAdmin, {
      jobId: created.jobId,
      resultPath,
      replicatePredictionId: "test-prediction-id",
    });
    expect(flipped).toBe(true);

    // Row state.
    const { data: row, error: readError } = await supabaseAdmin
      .from("jobs")
      .select("status, result_path, replicate_prediction_id, model_version, completed_at")
      .eq("id", created.jobId)
      .single();
    expect(readError).toBeNull();
    expect(row?.status).toBe("succeeded");
    expect(row?.result_path).toBe(resultPath);
    expect(row?.replicate_prediction_id).toBe("test-prediction-id");
    // model_version was written by recordJobPrediction and survives markJobSucceeded.
    expect(row?.model_version).toBe(BREAD_VERSION);
    expect(row?.completed_at).not.toBeNull();

    // Source object is gone.
    const { data: after } = await supabaseAdmin.storage.from(PHOTOS_BUCKET).list(`${user.id}/${created.jobId}`);
    expect(after?.some((f) => f.name === "source.jpg")).toBe(false);
  });

  it("markJobSucceeded no-ops on a non-processing row (F9 guard blocks resurrection)", async () => {
    const user = await makeUser("f9guard");

    const created = await createJobOrThrow({
      userId: user.id,
      fileExtension: "jpg",
      mimeType: "image/jpeg",
    });
    const put = await fetch(created.uploadUrl, {
      method: "PUT",
      headers: { "Content-Type": "image/jpeg" },
      body: tinyJpegPayload() as BodyInit,
    });
    expect(put.status).toBeGreaterThanOrEqual(200);
    expect(put.status).toBeLessThan(300);

    // Simulate the client watchdog winning the race: the row is already `failed`
    // when /callback's markJobSucceeded runs. The F9 guard (.eq status processing)
    // must NOT resurrect it to succeeded, and must NOT delete the source.
    await supabaseAdmin.from("jobs").update({ status: "failed", error_code: "timeout" }).eq("id", created.jobId);

    const flipped = await markJobSucceeded(supabaseAdmin, {
      jobId: created.jobId,
      resultPath: `${user.id}/${created.jobId}/result.jpg`,
      replicatePredictionId: "test-prediction-id",
    });
    expect(flipped).toBe(false);

    // Row stays failed; success fields are NOT written.
    const { data: row } = await supabaseAdmin
      .from("jobs")
      .select("status, result_path")
      .eq("id", created.jobId)
      .single();
    expect(row?.status).toBe("failed");
    expect(row?.result_path).toBeNull();

    // Source object is untouched (the winning failed-path delete owns it, not this no-op).
    const { data: after } = await supabaseAdmin.storage.from(PHOTOS_BUCKET).list(`${user.id}/${created.jobId}`);
    expect(after?.some((f) => f.name === "source.jpg")).toBe(true);
  });

  it("allows exactly one concurrent claim and one write-once prediction identity", async () => {
    const user = await makeUser("claim-race");
    const created = await createJobOrThrow({
      userId: user.id,
      fileExtension: "jpg",
      mimeType: "image/jpeg",
    });

    const claims = await Promise.all([
      claimJobForProcessing(supabaseAdmin, created.jobId),
      claimJobForProcessing(supabaseAdmin, created.jobId),
    ]);
    expect(claims.filter(Boolean)).toHaveLength(1);

    const writes = await Promise.all([
      recordJobPrediction(supabaseAdmin, {
        jobId: created.jobId,
        replicatePredictionId: "pred-a",
        modelVersion: "model-a",
      }),
      recordJobPrediction(supabaseAdmin, {
        jobId: created.jobId,
        replicatePredictionId: "pred-b",
        modelVersion: "model-b",
      }),
    ]);
    expect(writes.filter(Boolean)).toHaveLength(1);

    const { data: row, error } = (await supabaseAdmin
      .from("jobs")
      .select("status, replicate_prediction_id, model_version")
      .eq("id", created.jobId)
      .single()) as {
      data: {
        status: string;
        replicate_prediction_id: string | null;
        model_version: string | null;
      } | null;
      error: { message: string } | null;
    };
    expect(error).toBeNull();
    expect(row?.status).toBe("processing");
    expect([
      { replicate_prediction_id: "pred-a", model_version: "model-a" },
      { replicate_prediction_id: "pred-b", model_version: "model-b" },
    ]).toContainEqual({
      replicate_prediction_id: row?.replicate_prediction_id,
      model_version: row?.model_version,
    });

    const overwrite = await recordJobPrediction(supabaseAdmin, {
      jobId: created.jobId,
      replicatePredictionId: "pred-overwrite",
      modelVersion: "model-overwrite",
    });
    expect(overwrite).toBe(false);
  });
});

describe("read_cloud_usage (counted jobs and estimated USD)", () => {
  const created: TestUser[] = [];

  afterEach(async () => {
    for (const u of created) {
      await deleteTestUser(u.id);
    }
    created.length = 0;
  });

  async function makeUser(prefix?: string): Promise<TestUser> {
    const u = await createTestUser(prefix);
    created.push(u);
    return u;
  }

  it("counts only counted jobs created today, excluding failures before the claim and earlier days", async () => {
    const user = await makeUser("usage-count");
    const before = await readUsage();
    const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();

    await seedJobs(user.id, 1, { status: "queued" }); // counted (in flight: reserves its slot)
    await seedJobs(user.id, 1, { status: "processing", providerCalledAt: true }); // counted
    await seedJobs(user.id, 1, { status: "succeeded", providerCalledAt: true }); // counted
    await seedJobs(user.id, 1, { status: "failed", providerCalledAt: true }); // counted: claimed for the provider
    await seedJobs(user.id, 1, { status: "failed" }); // EXCLUDED: failed before the claim
    await seedJobs(user.id, 1, { status: "queued", createdAt: yesterday }); // EXCLUDED from today

    const after = await readUsage();
    expect(after.global.day.jobs - before.global.day.jobs).toBe(4);
    expect(usdUnits(after.global.day.usd) - usdUnits(before.global.day.usd)).toBe(4n * 11n);
    expect(after.paths.bread.day.jobs - before.paths.bread.day.jobs).toBe(4);
  });

  it("releases the slot AND the estimate of a failure before the claim; a claimed failure still counts", async () => {
    const user = await makeUser("usage-failed");
    const before = await readUsage();

    await seedJobs(user.id, 2, { status: "failed" });
    const mid = await readUsage();
    expect(mid.global.day.jobs).toBe(before.global.day.jobs);
    expect(mid.global.day.usd).toBe(before.global.day.usd);

    await seedJobs(user.id, 1, { status: "failed", providerCalledAt: true });
    const after = await readUsage();
    expect(after.global.day.jobs - mid.global.day.jobs).toBe(1);
    expect(usdUnits(after.global.day.usd) - usdUnits(mid.global.day.usd)).toBe(11n);
  });

  it("keeps counting a legacy failed row with a prediction id and no marker (the id clause, no backfill)", async () => {
    const user = await makeUser("usage-legacy-id");
    const before = await readUsage();

    await seedJobs(user.id, 1, { status: "failed", predictionId: "pred-legacy", providerCalledAt: null });
    const after = await readUsage();
    expect(after.global.day.jobs - before.global.day.jobs).toBe(1);
    expect(usdUnits(after.global.day.usd) - usdUnits(before.global.day.usd)).toBe(11n);
  });

  it("on one fixed set of rows and one fixed UTC window, the old and new predicates differ only on a failed row with only the marker", async () => {
    const user = await makeUser("usage-predicate-diff");
    // A fixed window in the past, outside today's and this month's live usage.
    const at = "2020-01-15T12:00:00.000Z";
    for (const status of ["queued", "processing", "succeeded", "failed"] as const) {
      for (const predictionId of [null, "pred-x"]) {
        for (const providerCalledAt of [null, at]) {
          await seedJobs(user.id, 1, { status, predictionId, providerCalledAt, createdAt: at });
        }
      }
    }
    // NEW is the DEPLOYED partial-index predicate, read back from the catalog, so a
    // migration that drops a clause or joins them with AND fails this truth table.
    // (Admission and usage are pinned behaviourally by the cases around this one.)
    const [indexPredicate] = await privilegedQuery<{ pred: string | null }>(
      "select pg_get_expr(indpred, indrelid) as pred from pg_index " +
        "where indexrelid = 'public.jobs_billable_created_at_idx'::regclass",
    );
    expect(indexPredicate).toBeDefined();
    expect(indexPredicate.pred).toBeTruthy();
    const OLD = "(status <> 'failed' or replicate_prediction_id is not null)";
    const NEW = `(${indexPredicate.pred})`;
    // Both predicates in ONE statement over the same rows, so nothing can move between them.
    const [row] = await privilegedQuery<{
      total: number;
      old_count: number;
      new_count: number;
      new_only: { status: string; has_id: boolean; has_marker: boolean }[] | null;
      old_only: number;
    }>(
      `select count(*)::int as total, ` +
        `count(*) filter (where ${OLD})::int as old_count, ` +
        `count(*) filter (where ${NEW})::int as new_count, ` +
        `jsonb_agg(jsonb_build_object('status', status, 'has_id', replicate_prediction_id is not null, ` +
        `'has_marker', provider_called_at is not null)) filter (where ${NEW} and not ${OLD}) as new_only, ` +
        `count(*) filter (where ${OLD} and not ${NEW})::int as old_only ` +
        `from public.jobs where user_id = '${user.id}' ` +
        `and created_at >= '2020-01-15T00:00:00Z' and created_at < '2020-01-16T00:00:00Z'`,
    );
    expect(row.total).toBe(16);
    expect(row.old_only).toBe(0);
    // 12 non-failed rows + 3 failed rows with the marker, the id or both.
    expect(row.new_count).toBe(15);
    expect(row.new_count - row.old_count).toBe(1);
    expect(row.new_only).toEqual([{ status: "failed", has_id: false, has_marker: true }]);
  });

  it("states the same three-clause predicate in admission, usage and the partial index", async () => {
    const rows = await privilegedQuery<{ site: string; def: string }>(
      "select 'admit' as site, pg_get_functiondef('public.admit_cloud_job(uuid,uuid,text,double precision,double precision,text,integer,boolean,boolean)'::regprocedure) as def " +
        "union all select 'usage', pg_get_functiondef('public.read_cloud_usage()'::regprocedure) " +
        "union all select 'index', pg_get_indexdef('public.jobs_billable_created_at_idx'::regclass)",
    );
    expect(rows.map((r) => r.site).sort()).toEqual(["admit", "index", "usage"]);
    for (const { site, def } of rows) {
      expect(def, site).toMatch(/provider_called_at IS NOT NULL/i);
      expect(def, site).toMatch(/replicate_prediction_id IS NOT NULL/i);
      expect(def, site).toMatch(/status <> 'failed'/i);
    }
  });

  it("reports every configured path, with zeros for an empty one, and USD as scale-4 strings", async () => {
    const usage = await readUsage();
    expect(Object.keys(usage.paths)).toContain("bread");
    for (const w of [usage.global.day, usage.global.month, usage.paths.bread.day, usage.paths.bread.month]) {
      expect(typeof w.jobs).toBe("number");
      expect(w.usd).toMatch(/^\d+\.\d{4}$/);
    }
  });
});

describe("admit_cloud_job (FR-014 guarded admission, every level)", () => {
  const created: TestUser[] = [];

  afterEach(async () => {
    for (const u of created) {
      await deleteTestUser(u.id);
    }
    created.length = 0;
  });

  async function makeUser(prefix?: string): Promise<TestUser> {
    const u = await createTestUser(prefix);
    created.push(u);
    return u;
  }

  /**
   * Discriminating probe for the EXECUTE grant ITSELF. A null env cap returns
   * `paused` BEFORE the lock or any table, so under a leaked EXECUTE grant this
   * call succeeds with `paused`; with the grant correctly absent it errors. An
   * error-not-null assertion on a positive call cannot tell those apart, because
   * the table grants would stop a leaked call further in.
   */
  async function expectAdmitExecuteDenied(client: SupabaseClient, userId: string): Promise<void> {
    const { data, error } = await admit(client, userId, { envCap: null });
    expect(error).not.toBeNull();
    expect(data).not.toBe("paused");
  }

  // ---- the admitted shape ---------------------------------------------------

  it("admits under every cap and inserts a queued row with the path and its cost snapshot", async () => {
    const user = await makeUser("admit-under");
    const before = await readUsage();

    const { data, error, jobId } = await admit(supabaseAdmin, user.id);
    expect(error).toBeNull();
    expect(data).toBe("admitted");

    const { data: row } = (await supabaseAdmin
      .from("jobs")
      .select("id, user_id, status, source_path, gamma, strength, replicate_prediction_id, path_id, est_cost_usd")
      .eq("id", jobId)
      .single()) as { data: Record<string, unknown> | null };
    expect(row).toMatchObject({
      id: jobId,
      user_id: user.id,
      status: "queued",
      source_path: `${user.id}/${jobId}/source.jpg`,
      gamma: 1.4,
      strength: 0.15,
      replicate_prediction_id: null,
      path_id: "bread",
      est_cost_usd: 0.0011,
    });

    const after = await readUsage();
    expect(after.global.day.jobs).toBe(before.global.day.jobs + 1);
  });

  // ---- daily job caps -------------------------------------------------------

  it("admits the last global daily slot and then answers daily_cap, inserting nothing", async () => {
    const user = await makeUser("admit-daily");
    const { global } = await readUsage();
    await setSettings({ global_daily_cap: global.day.jobs + 1 });

    const first = await admit(supabaseAdmin, user.id);
    expect(first).toMatchObject({ error: null, data: "admitted" });

    const second = await admit(supabaseAdmin, user.id);
    expect(second).toMatchObject({ error: null, data: "daily_cap" });
    expect(await jobExists(second.jobId)).toBe(false);
  });

  it("a positive env ceiling below the DB daily cap wins", async () => {
    const user = await makeUser("admit-env-ceiling");
    // At least one counted job today, so the ceiling below is positive (an env
    // value of 0 is the pause, a different case).
    await seedJobs(user.id, 1);
    const { global } = await readUsage();
    await setSettings({ global_daily_cap: global.day.jobs + 5 });

    const { data, error, jobId } = await admit(supabaseAdmin, user.id, { envCap: global.day.jobs });
    expect(error).toBeNull();
    expect(data).toBe("daily_cap");
    expect(await jobExists(jobId)).toBe(false);
  });

  it("a per-path daily cap of null is not enforced; 0 admits nothing on the path", async () => {
    const user = await makeUser("admit-path-daily");

    await setPath("bread", { daily_cap: null });
    expect((await admit(supabaseAdmin, user.id)).data).toBe("admitted");

    await setPath("bread", { daily_cap: 0 });
    const zero = await admit(supabaseAdmin, user.id);
    expect(zero).toMatchObject({ error: null, data: "daily_cap" });
    expect(await jobExists(zero.jobId)).toBe(false);
  });

  // ---- pause and fail-closed -----------------------------------------------

  it("answers paused for env 0, null or negative, before any work, inserting nothing", async () => {
    const user = await makeUser("admit-env-pause");
    for (const envCap of [0, null, -1]) {
      const { data, error, jobId } = await admit(supabaseAdmin, user.id, { envCap });
      expect(error).toBeNull();
      expect(data).toBe("paused");
      expect(await jobExists(jobId)).toBe(false);
    }
  });

  it("answers paused while the DB pause is on", async () => {
    const user = await makeUser("admit-db-pause");
    await setSettings({ paused: true });

    const { data, error, jobId } = await admit(supabaseAdmin, user.id);
    expect(error).toBeNull();
    expect(data).toBe("paused");
    expect(await jobExists(jobId)).toBe(false);
  });

  it("fails closed with paused when the settings row is missing, even with an active Bread and a positive env cap", async () => {
    const user = await makeUser("admit-no-settings");
    await privilegedQuery("delete from public.cloud_settings");
    try {
      const { data, error, jobId } = await admit(supabaseAdmin, user.id, { envCap: 1_000 });
      expect(error).toBeNull();
      expect(data).toBe("paused");
      expect(await jobExists(jobId)).toBe(false);
    } finally {
      await privilegedQuery(
        "insert into public.cloud_settings (global_daily_cap, global_monthly_cap, paused) values (3, 90, true)",
      );
    }
  });

  // ---- the active path ------------------------------------------------------

  it("answers no_path when no path is active, or when an explicit id is not the active path", async () => {
    const user = await makeUser("admit-no-path");

    const wrongId = await admit(supabaseAdmin, user.id, { pathId: "gpt-image" });
    expect(wrongId).toMatchObject({ error: null, data: "no_path" });
    expect(await jobExists(wrongId.jobId)).toBe(false);

    // An explicit id that IS the active path admits.
    expect((await admit(supabaseAdmin, user.id, { pathId: "bread" })).data).toBe("admitted");

    await setPath("bread", { is_active: false });
    const none = await admit(supabaseAdmin, user.id);
    expect(none).toMatchObject({ error: null, data: "no_path" });
    expect(await jobExists(none.jobId)).toBe(false);
  });

  it("the database refuses an active path that is disabled", async () => {
    const { error } = await supabaseAdmin.from("cloud_paths").update({ enabled: false }).eq("id", "bread");
    expect(error).not.toBeNull();
    expect(error?.message).toMatch(/cloud_paths_active_is_enabled/);

    const { data } = (await supabaseAdmin
      .from("cloud_paths")
      .select("enabled, is_active")
      .eq("id", "bread")
      .single()) as {
      data: { enabled: boolean; is_active: boolean } | null;
    };
    expect(data).toEqual({ enabled: true, is_active: true });
  });

  // ---- monthly job caps -----------------------------------------------------

  it("answers monthly_cap when rows dated earlier in the same UTC month use up the monthly cap", async () => {
    const user = await makeUser("admit-monthly");
    const before = await readUsage();
    // Dated at the very start of this UTC month — on any day but the 1st, that
    // is before today, so only the MONTHLY window can see it.
    await seedJobs(user.id, 1, { createdAt: before.month_start });
    await setSettings({ global_monthly_cap: before.global.month.jobs + 1 });

    const { data, error, jobId } = await admit(supabaseAdmin, user.id);
    expect(error).toBeNull();
    expect(data).toBe("monthly_cap");
    expect(await jobExists(jobId)).toBe(false);
  });

  it("answers monthly_cap at a per-path monthly cap", async () => {
    const user = await makeUser("admit-path-monthly");
    const { paths } = await readUsage();
    await setPath("bread", { monthly_cap: paths.bread.month.jobs });

    const { data, jobId } = await admit(supabaseAdmin, user.id);
    expect(data).toBe("monthly_cap");
    expect(await jobExists(jobId)).toBe(false);
  });

  // ---- windows --------------------------------------------------------------

  it("puts a row at 00:00:00 UTC in the new day and one just before it in the previous day", async () => {
    const user = await makeUser("admit-day-boundary");
    const before = await readUsage();
    await seedJobs(user.id, 1, { createdAt: before.day_start }); // today
    await seedJobs(user.id, 1, { createdAt: justBefore(before.day_start) }); // yesterday
    // Room for exactly one more today: true only if the 00:00 row counts and the
    // earlier one does not.
    await setSettings({ global_daily_cap: before.global.day.jobs + 2 });

    expect((await admit(supabaseAdmin, user.id)).data).toBe("admitted");
    expect((await admit(supabaseAdmin, user.id)).data).toBe("daily_cap");
  });

  it("puts a row at the first instant of the UTC month in the new month and one just before it in the previous month", async () => {
    const user = await makeUser("admit-month-boundary");
    const before = await readUsage();
    await seedJobs(user.id, 1, { createdAt: before.month_start }); // this month
    await seedJobs(user.id, 1, { createdAt: justBefore(before.month_start) }); // last month
    await setSettings({ global_monthly_cap: before.global.month.jobs + 2 });

    expect((await admit(supabaseAdmin, user.id)).data).toBe("admitted");
    expect((await admit(supabaseAdmin, user.id)).data).toBe("monthly_cap");
  });

  it("dates the row with a timestamp taken AFTER the admission lock, not at transaction start", async () => {
    const user = await makeUser("admit-post-lock-ts");
    const holderTag = `/* admission-clock-holder:${user.id} */`;
    const fixtureHolder = `pid <> pg_backend_pid() and state = 'active' and strpos(query, '${holderTag}') > 0`;
    const admissionLock = `locktype = 'advisory' and objsubid = 1
      and classid::bigint = (${ADMISSION_LOCK_KEY} >> 32) and objid::bigint = (${ADMISSION_LOCK_KEY} & 4294967295)`;
    // The sleep bounds the fixture's lifetime if the controller fails.
    // Cancellation after observing a waiter is the normal release path.
    const holder = privilegedQuery(
      `with holder as materialized (select pg_advisory_xact_lock(${ADMISSION_LOCK_KEY}))
       select pg_sleep(20) from holder ${holderTag}`,
    ).then(
      () => "The admission lock holder reached its fallback timeout.",
      (error: unknown) => (error instanceof Error ? error.message : String(error)),
    );
    let admission: Promise<AdmitResult> | undefined;

    try {
      const holderPid = await vi.waitFor(
        async () => {
          const holders = await privilegedQuery<{ pid: number }>(
            `select pid from pg_locks join pg_stat_activity using (pid)
           where ${admissionLock} and granted and ${fixtureHolder}`,
          );
          const row = holders.at(0);
          if (!row) throw new Error("The fixture has not acquired the admission lock.");
          return row.pid;
        },
        { timeout: 7_000 },
      );

      admission = admit(supabaseAdmin, user.id);
      const [admitted, releaseTimestamp] = await Promise.all([
        admission,
        vi.waitFor(
          async () => {
            const releases = await privilegedQuery<{ ts: string; released: boolean }>(
              `with observed as materialized (
               select clock_timestamp() as ts
               where exists (select from pg_locks where ${admissionLock}
                 and not granted and ${holderPid} = any(pg_blocking_pids(pid)))
             )
             select ts, pg_cancel_backend(${holderPid}) as released from observed`,
            );
            const row = releases.at(0);
            if (!row?.released) throw new Error("The admission did not wait on the fixture's lock.");
            return row.ts;
          },
          { timeout: 7_000 },
        ),
      ]);
      expect(await holder).toContain("canceling statement due to user request");
      expect(admitted).toMatchObject({ error: null, data: "admitted" });

      // The admitted row must use a clock value taken after the observed wait.
      const rows = await privilegedQuery<{ after_release: boolean; initial_timestamps_match: boolean }>(
        `select created_at >= '${releaseTimestamp}'::timestamptz as after_release,
                created_at = updated_at as initial_timestamps_match
           from public.jobs where id = '${admitted.jobId}'`,
      );
      expect(rows).toEqual([{ after_release: true, initial_timestamps_match: true }]);
    } finally {
      try {
        await privilegedQuery(`select pg_cancel_backend(pid) from pg_stat_activity where ${fixtureHolder}`);
      } finally {
        await Promise.allSettled([holder, admission]);
      }
    }
  });

  // ---- money ----------------------------------------------------------------

  it("admits when estimated usage + estimate equals the daily budget, and answers daily_budget one cent over", async () => {
    const user = await makeUser("admit-daily-budget");
    await setPath("bread", { est_cost_usd: "0.0500" });

    const before = usdUnits((await readUsage()).global.day.usd);
    await setSettings({ global_daily_budget_usd: usdString(before + 500n) });
    expect((await admit(supabaseAdmin, user.id)).data).toBe("admitted");

    const now = usdUnits((await readUsage()).global.day.usd);
    expect(now).toBe(before + 500n);
    // usage + estimate = budget + one cent.
    await setSettings({ global_daily_budget_usd: usdString(now + 500n - 100n) });
    const over = await admit(supabaseAdmin, user.id);
    expect(over).toMatchObject({ error: null, data: "daily_budget" });
    expect(await jobExists(over.jobId)).toBe(false);
  });

  it("admits at exactly the monthly budget and answers monthly_budget one cent over", async () => {
    const user = await makeUser("admit-monthly-budget");
    await setPath("bread", { est_cost_usd: "0.0500" });

    const before = usdUnits((await readUsage()).paths.bread.month.usd);
    await setPath("bread", { monthly_budget_usd: usdString(before + 500n) });
    expect((await admit(supabaseAdmin, user.id)).data).toBe("admitted");

    const now = usdUnits((await readUsage()).paths.bread.month.usd);
    await setPath("bread", { monthly_budget_usd: usdString(now + 500n - 100n) });
    const over = await admit(supabaseAdmin, user.id);
    expect(over).toMatchObject({ error: null, data: "monthly_budget" });
    expect(await jobExists(over.jobId)).toBe(false);
  });

  it("answers monthly_cap, not daily_budget, when the daily money and the monthly count are both used up", async () => {
    const user = await makeUser("admit-order");
    const usage = await readUsage();
    await setSettings({
      global_daily_budget_usd: usage.global.day.usd, // usage + 0.0011 > budget
      global_monthly_cap: usage.global.month.jobs, // count >= cap
    });

    const { data, jobId } = await admit(supabaseAdmin, user.id);
    expect(data).toBe("monthly_cap");
    expect(await jobExists(jobId)).toBe(false);
  });

  it("keeps the snapshotted est_cost_usd when the path's estimate is edited after admission", async () => {
    const user = await makeUser("admit-snapshot");
    // An estimate unlike the column default (0.0011), so a row that took the
    // default instead of the path's estimate is caught too.
    await setPath("bread", { est_cost_usd: "0.0500" });
    const { jobId, data } = await admit(supabaseAdmin, user.id);
    expect(data).toBe("admitted");

    await setPath("bread", { est_cost_usd: "0.2500" });

    const { data: row } = (await supabaseAdmin.from("jobs").select("est_cost_usd").eq("id", jobId).single()) as {
      data: { est_cost_usd: number } | null;
    };
    expect(row?.est_cost_usd).toBe(0.05);
  });

  describe("on a temporary path with no jobs", () => {
    const TEMP = "it-temp-path";

    beforeEach(async () => {
      await privilegedQuery(
        "insert into public.cloud_paths (id, label, enabled, is_active, est_cost_usd) " +
          `values ('${TEMP}', 'Integration temp', true, false, 0.0011) on conflict (id) do nothing`,
      );
      // Activate it in two statements, as update_cloud_path does.
      await setPath("bread", { is_active: false });
      await setPath(TEMP, { is_active: true });
    });

    afterEach(async () => {
      await applyPolicy(BASELINE_SETTINGS);
      await privilegedQuery(`delete from public.jobs where path_id = '${TEMP}'`);
      await privilegedQuery(`delete from public.cloud_paths where id = '${TEMP}'`);
    });

    it("an empty window starts at zero: estimate equal to the path budget admits once", async () => {
      const user = await makeUser("admit-empty-window");
      await setPath(TEMP, { daily_budget_usd: "0.0011" });

      expect((await admit(supabaseAdmin, user.id)).data).toBe("admitted");
      expect((await admit(supabaseAdmin, user.id)).data).toBe("daily_budget");
    });

    it("an estimate of 0 against a budget of 0 admits", async () => {
      const user = await makeUser("admit-zero-zero");
      await setPath(TEMP, { est_cost_usd: "0.0000", daily_budget_usd: "0.0000", monthly_budget_usd: "0.0000" });

      const { data, jobId } = await admit(supabaseAdmin, user.id);
      expect(data).toBe("admitted");
      const { data: row } = (await supabaseAdmin.from("jobs").select("path_id").eq("id", jobId).single()) as {
        data: { path_id: string } | null;
      };
      expect(row?.path_id).toBe(TEMP);
    });

    it("counts another path against the global monthly budget and leaves this path's caps available", async () => {
      const user = await makeUser("admit-global-monthly-budget");
      await seedJobs(user.id, 1, { pathId: "bread", estCostUsd: "0.0800" });
      const { global } = await readUsage();
      const atBudget = usdUnits(global.month.usd) + 11n;
      await setPath(TEMP, { daily_cap: 1, monthly_cap: 1, monthly_budget_usd: "0.0011" });

      await setSettings({ global_monthly_budget_usd: usdString(atBudget - 1n) });
      const blocked = await admit(supabaseAdmin, user.id);
      expect(blocked).toMatchObject({ error: null, data: "monthly_budget" });
      expect(await jobExists(blocked.jobId)).toBe(false);

      await setSettings({ global_monthly_budget_usd: usdString(atBudget) });
      expect(await admit(supabaseAdmin, user.id)).toMatchObject({ error: null, data: "admitted" });
    });
  });

  it("rejects NaN in budgets and in path and job estimates", async () => {
    for (const column of ["global_daily_budget_usd", "global_monthly_budget_usd"]) {
      const { error } = await supabaseAdmin
        .from("cloud_settings")
        .update({ [column]: "NaN" })
        .eq("id", true);
      expect(error?.code, column).toBe("23514");
    }
    for (const column of ["daily_budget_usd", "monthly_budget_usd", "est_cost_usd"]) {
      const { error } = await supabaseAdmin
        .from("cloud_paths")
        .update({ [column]: "NaN" })
        .eq("id", "bread");
      expect(error?.code, column).toBe("23514");
    }
    const user = await makeUser("admit-nan-estimate");
    const admission = await admit(supabaseAdmin, user.id);
    expect(admission).toMatchObject({ error: null, data: "admitted" });
    const { error } = await supabaseAdmin.from("jobs").update({ est_cost_usd: "NaN" }).eq("id", admission.jobId);
    expect(error?.code).toBe("23514");
  });

  // ---- billable predicate under admission ----------------------------------

  it("does not let a failure before the claim consume a slot", async () => {
    const user = await makeUser("admit-premodel-fail");
    const { global } = await readUsage();
    await seedJobs(user.id, 1, { status: "failed" });
    await setSettings({ global_daily_cap: global.day.jobs + 1 });

    expect((await admit(supabaseAdmin, user.id)).data).toBe("admitted");
  });

  it("lets a failed job claimed for the provider consume a slot", async () => {
    const user = await makeUser("admit-postmodel-fail");
    const { global } = await readUsage();
    await seedJobs(user.id, 1, { status: "failed", providerCalledAt: true });
    await setSettings({ global_daily_cap: global.day.jobs + 1 });

    const { data, jobId } = await admit(supabaseAdmin, user.id);
    expect(data).toBe("daily_cap");
    expect(await jobExists(jobId)).toBe(false);
  });

  it("a job claimed through claimJobForProcessing that then fails keeps its slot", async () => {
    const user = await makeUser("admit-claimed-fail");
    const before = await readUsage();
    const admitted = await admit(supabaseAdmin, user.id);
    expect(admitted.data).toBe("admitted");

    const claimed = await claimJobForProcessing(supabaseAdmin, admitted.jobId);
    expect(claimed?.status).toBe("processing");
    expect(claimed?.provider_called_at).not.toBeNull();
    // e.g. a Replicate 429 after the claim
    expect(
      await markJobFailed(supabaseAdmin, {
        jobId: admitted.jobId,
        errorCode: "provider_rate_limited",
      }),
    ).toBe(true);

    const after = await readUsage();
    expect(after.global.day.jobs - before.global.day.jobs).toBe(1);
    await setSettings({ global_daily_cap: after.global.day.jobs });
    expect((await admit(supabaseAdmin, user.id)).data).toBe("daily_cap");
  });

  it("a job that fails before the claim releases its slot", async () => {
    const user = await makeUser("admit-unclaimed-fail");
    const before = await readUsage();
    const admitted = await admit(supabaseAdmin, user.id);
    expect(admitted.data).toBe("admitted");

    // e.g. the source never arrived: the queued row fails, no claim, no marker
    expect(
      await markJobFailed(supabaseAdmin, {
        jobId: admitted.jobId,
        errorCode: "start_failed",
      }),
    ).toBe(true);

    const after = await readUsage();
    expect(after.global.day.jobs).toBe(before.global.day.jobs);
    expect(after.global.day.usd).toBe(before.global.day.usd);
    await setSettings({ global_daily_cap: after.global.day.jobs + 1 });
    expect((await admit(supabaseAdmin, user.id)).data).toBe("admitted");
  });

  it("an old-code claim (no marker) that records a prediction id and then fails still counts", async () => {
    const user = await makeUser("admit-oldcode-fail");
    const before = await readUsage();
    const admitted = await admit(supabaseAdmin, user.id);
    expect(admitted.data).toBe("admitted");

    // The pre-seam Edge Function during the rollout window: claim without the marker...
    const { data: claimedRows, error: claimError } = await supabaseAdmin
      .from("jobs")
      .update({ status: "processing" })
      .eq("id", admitted.jobId)
      .eq("status", "queued")
      .select("id");
    expect(claimError).toBeNull();
    expect(claimedRows).toHaveLength(1);
    // ...then the prediction id after the provider call, then a failure.
    expect(
      await recordJobPrediction(supabaseAdmin, {
        jobId: admitted.jobId,
        replicatePredictionId: "pred-oldcode",
        modelVersion: BREAD_VERSION,
      }),
    ).toBe(true);
    expect(
      await markJobFailed(supabaseAdmin, {
        jobId: admitted.jobId,
        errorCode: "replicate_failed",
      }),
    ).toBe(true);

    const { data: row } = await supabaseAdmin
      .from("jobs")
      .select("status, provider_called_at, replicate_prediction_id")
      .eq("id", admitted.jobId)
      .single();
    expect(row).toEqual({ status: "failed", provider_called_at: null, replicate_prediction_id: "pred-oldcode" });
    const after = await readUsage();
    expect(after.global.day.jobs - before.global.day.jobs).toBe(1);
  });

  // ---- grants ---------------------------------------------------------------

  it("anon cannot execute any of the three RPCs or read either policy table", async () => {
    const user = await makeUser("admit-deny-anon");
    const anon = createSupabaseClient(supabaseUrl, supabaseAnonKey);
    const before = await readUsage();

    const positive = await admit(anon, user.id);
    expect(positive.error).not.toBeNull();
    expect(positive.data).not.toBe("admitted");
    expect(await jobExists(positive.jobId)).toBe(false);
    await expectAdmitExecuteDenied(anon, user.id);

    expect((await anon.rpc("read_cloud_usage")).error).not.toBeNull();
    expect((await anon.rpc("update_cloud_path", updateBreadArgs())).error).not.toBeNull();
    expect((await anon.from("cloud_settings").select("*")).error).not.toBeNull();
    expect((await anon.from("cloud_paths").select("*")).error).not.toBeNull();

    expect((await readUsage()).global.day.jobs).toBe(before.global.day.jobs);
  });

  it("an authenticated user cannot execute any of the three RPCs or read either policy table", async () => {
    const user = await makeUser("admit-deny-user");
    const before = await readUsage();

    const positive = await admit(user.client, user.id);
    expect(positive.error).not.toBeNull();
    expect(positive.data).not.toBe("admitted");
    expect(await jobExists(positive.jobId)).toBe(false);
    await expectAdmitExecuteDenied(user.client, user.id);

    // A leaked EXECUTE on read_cloud_usage would SUCCEED for an authenticated
    // user (they can SELECT their own jobs), so an error here is the grant.
    const usage = await user.client.rpc("read_cloud_usage");
    expect(usage.error).not.toBeNull();
    expect(usage.error?.message).toMatch(/permission denied for function/);
    const edit = await user.client.rpc("update_cloud_path", updateBreadArgs());
    expect(edit.error).not.toBeNull();
    expect(edit.error?.message).toMatch(/permission denied for function/);
    expect((await user.client.from("cloud_settings").select("*")).error).not.toBeNull();
    expect((await user.client.from("cloud_paths").select("*")).error).not.toBeNull();

    expect((await readUsage()).global.day.jobs).toBe(before.global.day.jobs);
  });

  it("service_role can read and update both policy tables and execute all three RPCs", async () => {
    const user = await makeUser("admit-service-role");

    const settings = await supabaseAdmin.from("cloud_settings").select("*");
    expect(settings.error).toBeNull();
    expect(settings.data).toHaveLength(1);
    const paths = await supabaseAdmin.from("cloud_paths").select("*");
    expect(paths.error).toBeNull();
    expect((paths.data ?? []).map((p: { id: string }) => p.id)).toContain("bread");

    await setSettings({ global_monthly_cap: 1_000_000 });
    await setPath("bread", { label: "Bread (Replicate)" });

    expect((await supabaseAdmin.rpc("read_cloud_usage")).error).toBeNull();
    const edit = await supabaseAdmin.rpc("update_cloud_path", updateBreadArgs(await pathRevision("bread")));
    expect(edit).toMatchObject({ error: null, data: "updated" });
    expect((await admit(supabaseAdmin, user.id)).data).toBe("admitted");
  });

  it("limits service_role to SELECT and UPDATE on the policy tables", async () => {
    const grants = await privilegedQuery<{ policy_table: string; privilege: string }>(
      `select policy_table, privilege
       from (values ('public.cloud_paths'), ('public.cloud_settings')) as policy_tables(policy_table)
       cross join unnest(array['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER', 'MAINTAIN'])
         as privileges(privilege)
       where has_table_privilege('service_role', policy_table, privilege)
       order by policy_table, privilege`,
    );
    expect(grants).toEqual([
      { policy_table: "public.cloud_paths", privilege: "SELECT" },
      { policy_table: "public.cloud_paths", privilege: "UPDATE" },
      { policy_table: "public.cloud_settings", privilege: "SELECT" },
      { policy_table: "public.cloud_settings", privilege: "UPDATE" },
    ]);
  });
});

/**
 * The Sunburst path and the maintainer bypass of the DB pause (change
 * `gpt-image-26-sunburst-delivery`, migration 20261205120000). The bypass is a
 * flag on the one guarded write: it skips the DB `paused` check and nothing else.
 * Who may send it is the handler's decision (`ADMIN_USER_IDS`), not the database's.
 */
describe("Sunburst path and the maintainer pause bypass (admit_cloud_job p_bypass_pause)", () => {
  const created: TestUser[] = [];

  afterEach(async () => {
    for (const u of created) {
      await deleteTestUser(u.id);
    }
    created.length = 0;
  });

  async function makeUser(prefix?: string): Promise<TestUser> {
    const u = await createTestUser(prefix);
    created.push(u);
    return u;
  }

  /**
   * The 8-key call. `bypassPause` is sent as given, `null` included, so the
   * fail-closed handling of an explicit null is exercised. The 7-key `admit`
   * helper above is the old caller's shape and stays as it is.
   */
  async function admitWithBypass(
    userId: string,
    bypassPause: boolean | null,
    opts: { pathId?: string | null; envCap?: number } = {},
  ): Promise<AdmitResult> {
    const jobId = crypto.randomUUID();
    const result = (await supabaseAdmin.rpc("admit_cloud_job", {
      p_job_id: jobId,
      p_user_id: userId,
      p_source_path: `${userId}/${jobId}/source.jpg`,
      p_gamma: null,
      p_strength: null,
      p_path_id: opts.pathId ?? null,
      p_env_cap: opts.envCap ?? INT4_MAX,
      p_bypass_pause: bypassPause,
    })) as { data: string | null; error: { message: string } | null };
    return { ...result, jobId };
  }

  /** Activate Sunburst through the panel's own guarded write, without path caps so earlier runs cannot decline it. */
  async function activateSunburst(): Promise<void> {
    const res = await supabaseAdmin.rpc("update_cloud_path", {
      p_path_id: "sunburst",
      p_admin: null,
      p_enabled: true,
      p_activate: true,
      p_daily_cap: null,
      p_monthly_cap: null,
      p_daily_budget_usd: null,
      p_monthly_budget_usd: null,
      p_est_cost_usd: "0.2100",
      p_expected_revision: await pathRevision("sunburst"),
    });
    expect(res).toMatchObject({ error: null, data: "updated" });
  }

  it("(a) accepts the openai provider and still rejects any other value", async () => {
    const { data, error } = await supabaseAdmin.from("cloud_paths").select("provider").eq("id", "sunburst").single();
    expect(error).toBeNull();
    expect(data?.provider).toBe("openai");

    const replicate = await supabaseAdmin.from("cloud_paths").update({ provider: "replicate" }).eq("id", "sunburst");
    expect(replicate.error).toBeNull();
    const openai = await supabaseAdmin.from("cloud_paths").update({ provider: "openai" }).eq("id", "sunburst");
    expect(openai.error).toBeNull();

    const bogus = await supabaseAdmin.from("cloud_paths").update({ provider: "anthropic" }).eq("id", "sunburst");
    expect(bogus.error?.code).toBe("23514");
  });

  it("(b) seeds sunburst disabled and inactive at $0.21, 3/day, 30/month, and Bread stays the active path", () => {
    // The pre-fixture snapshot: what the migration seeded, not what applyPolicy wrote.
    expect(migratedPaths).toEqual([
      expect.objectContaining({ id: "bread", provider: "replicate", enabled: true, is_active: true }),
      {
        id: "sunburst",
        label: "GPT-Image-2.6 Sunburst (OpenAI)",
        provider: "openai",
        enabled: false,
        is_active: false,
        daily_cap: 3,
        monthly_cap: 30,
        est_cost_usd: "0.2100",
      },
    ]);
  });

  it("(c) with sunburst activated through update_cloud_path, admission snapshots its id and estimate", async () => {
    const user = await makeUser("sunburst-admit");
    await activateSunburst();

    const { data, error, jobId } = await admit(supabaseAdmin, user.id, { pathId: "sunburst" });
    expect(error).toBeNull();
    expect(data).toBe("admitted");
    const { data: row } = (await supabaseAdmin
      .from("jobs")
      .select("path_id, est_cost_usd::text")
      .eq("id", jobId)
      .single()) as { data: Record<string, unknown> | null };
    expect(row).toEqual({ path_id: "sunburst", est_cost_usd: "0.2100" });
  });

  it("(d) a client that saw Bread gets no_path once Sunburst is active, and nothing is inserted", async () => {
    const user = await makeUser("sunburst-stale-path");
    await activateSunburst();

    const stale = await admit(supabaseAdmin, user.id, { pathId: "bread" });
    expect(stale).toMatchObject({ error: null, data: "no_path" });
    expect(await jobExists(stale.jobId)).toBe(false);
  });

  it("(e) under the DB pause, no bypass (false or null) answers paused; true admits", async () => {
    const user = await makeUser("bypass-pause");
    await setSettings({ paused: true });

    for (const flag of [false, null]) {
      const declined = await admitWithBypass(user.id, flag);
      expect(declined, String(flag)).toMatchObject({ error: null, data: "paused" });
      expect(await jobExists(declined.jobId)).toBe(false);
    }

    const bypassed = await admitWithBypass(user.id, true);
    expect(bypassed).toMatchObject({ error: null, data: "admitted" });
    expect(await jobExists(bypassed.jobId)).toBe(true);
  });

  it("(f) the bypass does not skip a cap: a used-up daily cap still answers daily_cap", async () => {
    const user = await makeUser("bypass-cap");
    const { global } = await readUsage();
    await setSettings({ paused: true, global_daily_cap: global.day.jobs });

    const res = await admitWithBypass(user.id, true);
    expect(res).toMatchObject({ error: null, data: "daily_cap" });
    expect(await jobExists(res.jobId)).toBe(false);
  });

  it("(f2) the bypass does not skip the env kill-switch or a path mismatch", async () => {
    const user = await makeUser("bypass-env");
    await setSettings({ paused: true });

    const env = await admitWithBypass(user.id, true, { envCap: 0 });
    expect(env).toMatchObject({ error: null, data: "paused" });

    const path = await admitWithBypass(user.id, true, { pathId: "sunburst" });
    expect(path).toMatchObject({ error: null, data: "no_path" });
    expect(await jobExists(path.jobId)).toBe(false);
  });

  it("(g) a missing settings row still answers paused with the bypass", async () => {
    const user = await makeUser("bypass-no-settings");
    await privilegedQuery("delete from public.cloud_settings");
    try {
      const res = await admitWithBypass(user.id, true, { envCap: 1_000 });
      expect(res).toMatchObject({ error: null, data: "paused" });
      expect(await jobExists(res.jobId)).toBe(false);
    } finally {
      await privilegedQuery(
        "insert into public.cloud_settings (global_daily_cap, global_monthly_cap, paused) values (3, 90, true)",
      );
    }
  });

  // Since 20261223120000 the one overload carries a ninth argument, p_allow_test_path.
  it("(h) exactly one admit_cloud_job overload exists, and only service_role may execute it", async () => {
    const rows = await privilegedQuery<{ signature: string; anon: boolean; authed: boolean; service: boolean }>(
      "select p.oid::regprocedure::text as signature, " +
        "has_function_privilege('anon', p.oid, 'EXECUTE') as anon, " +
        "has_function_privilege('authenticated', p.oid, 'EXECUTE') as authed, " +
        "has_function_privilege('service_role', p.oid, 'EXECUTE') as service " +
        "from pg_proc p join pg_namespace n on n.oid = p.pronamespace " +
        "where n.nspname = 'public' and p.proname = 'admit_cloud_job'",
    );
    expect(rows).toEqual([
      {
        signature: "admit_cloud_job(uuid,uuid,text,double precision,double precision,text,integer,boolean,boolean)",
        anon: false,
        authed: false,
        service: true,
      },
    ]);
  });

  it("(i) a 7-key caller (the deployed Worker's shape) still admits, and is never bypassed", async () => {
    const user = await makeUser("seven-key");

    const open = await admit(supabaseAdmin, user.id);
    expect(open).toMatchObject({ error: null, data: "admitted" });

    await setSettings({ paused: true });
    const paused = await admit(supabaseAdmin, user.id);
    expect(paused).toMatchObject({ error: null, data: "paused" });
    expect(await jobExists(paused.jobId)).toBe(false);
  });
});

/**
 * The MAXIM path (change `maxim-cloud-path`, migration 20261222120000): one more
 * CHECK value and a row seeded disabled. It ships dark, so admission must refuse
 * it until the owner enables and activates it.
 */
describe("MAXIM path (migration 20261222120000)", () => {
  const created: TestUser[] = [];

  afterEach(async () => {
    for (const u of created) {
      await deleteTestUser(u.id);
    }
    created.length = 0;
  });

  it("(a) seeds maxim disabled and inactive on replicate-maxim at $0.02, 3/day, 30/month", () => {
    // The pre-fixture snapshot: what the migration seeded, not what applyPolicy wrote.
    expect(migratedMaxim).toEqual({
      id: "maxim",
      label: "MAXIM denoise (Replicate)",
      provider: "replicate-maxim",
      enabled: false,
      is_active: false,
      daily_cap: 3,
      monthly_cap: 30,
      est_cost_usd: "0.0200",
    });
  });

  it("(b) the provider CHECK admits replicate-maxim and rejects a near-miss value", async () => {
    // Another row takes the new value: the CHECK, not the seed insert alone, admits it.
    // SUNBURST_SEED carries the provider, so the next applyPolicy restores `openai`.
    const admitted = await supabaseAdmin
      .from("cloud_paths")
      .update({ provider: "replicate-maxim" })
      .eq("id", "sunburst");
    expect(admitted.error).toBeNull();

    for (const bogus of ["replicate_maxim", "maxim", "Replicate-MAXIM"]) {
      const res = await supabaseAdmin.from("cloud_paths").update({ provider: bogus }).eq("id", "maxim");
      expect(res.error?.code, bogus).toBe("23514");
    }
  });

  it("(c) admission with p_path_id 'maxim' answers no_path while the row is disabled, and inserts nothing", async () => {
    const user = await createTestUser("maxim-disabled");
    created.push(user);

    const res = await admit(supabaseAdmin, user.id, { pathId: "maxim" });
    expect(res).toMatchObject({ error: null, data: "no_path" });
    expect(await jobExists(res.jobId)).toBe(false);
  });
});

/**
 * The admin test path (change `cloud-admin-test-path`, migration 20261223120000).
 * `cloud_settings.admin_test_path_id` names one path a maintainer may submit to
 * while the public keeps the active path. The database unlocks it only for a
 * call with `p_allow_test_path = true` (sent only for a maintainer) AND a
 * `p_path_id` equal to that id, whatever the row's `enabled` / `is_active`.
 * Test jobs count like any other job. Every other call resolves the active path
 * exactly as before. `beforeEach` clears the setting with the rest of the baseline.
 */
describe("admin test path (admit_cloud_job p_allow_test_path)", () => {
  const created: TestUser[] = [];

  // MAXIM's seeded 3/day and 30/month count every maxim job on the stack, so a
  // local manual test could decline an admission this block expects. Clear them
  // here; the file's beforeEach puts the seed back before the next test.
  beforeEach(async () => {
    await setPath("maxim", { daily_cap: null, monthly_cap: null });
  });

  afterEach(async () => {
    for (const u of created) {
      await deleteTestUser(u.id);
    }
    created.length = 0;
  });

  async function makeUser(prefix?: string): Promise<TestUser> {
    const u = await createTestUser(prefix);
    created.push(u);
    return u;
  }

  /** The 9-key call, the shape the Phase 2 handler sends. Flags are sent as given, `null` included. */
  async function admitAsCaller(
    userId: string,
    opts: { allowTestPath: boolean | null; bypassPause?: boolean | null; pathId?: string | null; envCap?: number },
  ): Promise<AdmitResult> {
    const jobId = crypto.randomUUID();
    const result = (await supabaseAdmin.rpc("admit_cloud_job", {
      p_job_id: jobId,
      p_user_id: userId,
      p_source_path: `${userId}/${jobId}/source.jpg`,
      p_gamma: null,
      p_strength: null,
      p_path_id: opts.pathId ?? null,
      p_env_cap: opts.envCap ?? INT4_MAX,
      p_bypass_pause: opts.bypassPause ?? false,
      p_allow_test_path: opts.allowTestPath,
    })) as { data: string | null; error: { message: string } | null };
    return { ...result, jobId };
  }

  async function jobRow(jobId: string): Promise<Record<string, unknown> | null> {
    const { data } = (await supabaseAdmin
      .from("jobs")
      .select("path_id, est_cost_usd::text")
      .eq("id", jobId)
      .maybeSingle()) as { data: Record<string, unknown> | null };
    return data;
  }

  it("(a) seeds no admin test path", async () => {
    // The column is new and nullable with no default; beforeEach also writes null,
    // so this pins that null is accepted and read back as null.
    const { data, error } = await supabaseAdmin.from("cloud_settings").select("admin_test_path_id").single();
    expect(error).toBeNull();
    expect(data).toEqual({ admin_test_path_id: null });
  });

  it("(b) a maintainer is admitted on a DISABLED test path, and the row snapshots its id and estimate", async () => {
    const user = await makeUser("test-path-admit");
    await setSettings({ admin_test_path_id: "maxim" });

    const res = await admitAsCaller(user.id, { allowTestPath: true, pathId: "maxim" });
    expect(res).toMatchObject({ error: null, data: "admitted" });
    expect(await jobRow(res.jobId)).toEqual({ path_id: "maxim", est_cost_usd: "0.0200" });

    // The public flags did not move: the test path is still disabled and inactive.
    const { data: maxim } = await supabaseAdmin
      .from("cloud_paths")
      .select("enabled, is_active")
      .eq("id", "maxim")
      .single();
    expect(maxim).toEqual({ enabled: false, is_active: false });
  });

  it("(c) a non-maintainer (flag false or null) naming the test path gets no_path, and nothing is inserted", async () => {
    const user = await makeUser("test-path-public");
    await setSettings({ admin_test_path_id: "maxim" });

    for (const flag of [false, null]) {
      const res = await admitAsCaller(user.id, { allowTestPath: flag, pathId: "maxim" });
      expect(res, String(flag)).toMatchObject({ error: null, data: "no_path" });
      expect(await jobExists(res.jobId)).toBe(false);
    }
  });

  it("(d) a maintainer naming a path that is neither the test path nor the active one gets no_path", async () => {
    const user = await makeUser("test-path-other");
    await setSettings({ admin_test_path_id: "maxim" });

    for (const pathId of ["sunburst", "no-such-path"]) {
      const res = await admitAsCaller(user.id, { allowTestPath: true, pathId });
      expect(res, pathId).toMatchObject({ error: null, data: "no_path" });
      expect(await jobExists(res.jobId)).toBe(false);
    }
  });

  it("(e) with no test path set, a maintainer naming a non-active path gets no_path", async () => {
    const user = await makeUser("test-path-none");

    const res = await admitAsCaller(user.id, { allowTestPath: true, pathId: "maxim" });
    expect(res).toMatchObject({ error: null, data: "no_path" });
    expect(await jobExists(res.jobId)).toBe(false);
  });

  it("(f) a maintainer naming the active path is admitted on the active path, with its estimate", async () => {
    const user = await makeUser("test-path-active");
    await setSettings({ admin_test_path_id: "maxim" });

    const res = await admitAsCaller(user.id, { allowTestPath: true, pathId: "bread" });
    expect(res).toMatchObject({ error: null, data: "admitted" });
    expect(await jobRow(res.jobId)).toEqual({ path_id: "bread", est_cost_usd: "0.0011" });
  });

  it("(g) the test path's own daily cap is enforced", async () => {
    const user = await makeUser("test-path-cap");
    const { paths } = await readUsage();
    await setPath("maxim", { daily_cap: paths.maxim.day.jobs });
    await setSettings({ admin_test_path_id: "maxim" });

    const res = await admitAsCaller(user.id, { allowTestPath: true, pathId: "maxim" });
    expect(res).toMatchObject({ error: null, data: "daily_cap" });
    expect(await jobExists(res.jobId)).toBe(false);
  });

  it("(g2) a used-up global daily cap declines a test job too", async () => {
    const user = await makeUser("test-path-global-full");
    const { global } = await readUsage();
    await setSettings({ admin_test_path_id: "maxim", global_daily_cap: global.day.jobs });

    const res = await admitAsCaller(user.id, { allowTestPath: true, pathId: "maxim" });
    expect(res).toMatchObject({ error: null, data: "daily_cap" });
    expect(await jobExists(res.jobId)).toBe(false);
  });

  it("(h) a test job counts toward the global daily cap, so the next public job gets daily_cap", async () => {
    const maintainer = await makeUser("test-path-global-admin");
    const member = await makeUser("test-path-global-public");
    const { global } = await readUsage();
    // Room for exactly one more job, across every path.
    await setSettings({ admin_test_path_id: "maxim", global_daily_cap: global.day.jobs + 1 });

    const test = await admitAsCaller(maintainer.id, { allowTestPath: true, pathId: "maxim" });
    expect(test).toMatchObject({ error: null, data: "admitted" });

    const usage = await readUsage();
    expect(usage.global.day.jobs).toBe(global.day.jobs + 1);
    expect(usage.paths.maxim.day.jobs).toBeGreaterThanOrEqual(1);

    const pub = await admitAsCaller(member.id, { allowTestPath: false, pathId: "bread" });
    expect(pub).toMatchObject({ error: null, data: "daily_cap" });
    expect(await jobExists(pub.jobId)).toBe(false);
  });

  it("(i) the flag does not skip the DB pause; the pause bypass and the flag together admit", async () => {
    const user = await makeUser("test-path-paused");
    await setSettings({ admin_test_path_id: "maxim", paused: true });

    const paused = await admitAsCaller(user.id, { allowTestPath: true, pathId: "maxim" });
    expect(paused).toMatchObject({ error: null, data: "paused" });
    expect(await jobExists(paused.jobId)).toBe(false);

    const env = await admitAsCaller(user.id, { allowTestPath: true, bypassPause: true, pathId: "maxim", envCap: 0 });
    expect(env).toMatchObject({ error: null, data: "paused" });

    const both = await admitAsCaller(user.id, { allowTestPath: true, bypassPause: true, pathId: "maxim" });
    expect(both).toMatchObject({ error: null, data: "admitted" });
    expect(await jobRow(both.jobId)).toEqual({ path_id: "maxim", est_cost_usd: "0.0200" });
  });

  it("(j) an unknown id in admin_test_path_id is refused by the foreign key", async () => {
    const res = await supabaseAdmin
      .from("cloud_settings")
      .update({ admin_test_path_id: "no-such-path" })
      .eq("id", true)
      .select("id");
    expect(res.error?.code).toBe("23503");
  });

  it("(k) an 8-key call (the deployed Worker's shape) resolves and is never unlocked, bypass included", async () => {
    const user = await makeUser("test-path-eight-key");
    await setSettings({ admin_test_path_id: "maxim" });

    const jobId = crypto.randomUUID();
    const eight = (await supabaseAdmin.rpc("admit_cloud_job", {
      p_job_id: jobId,
      p_user_id: user.id,
      p_source_path: `${user.id}/${jobId}/source.jpg`,
      p_gamma: null,
      p_strength: null,
      p_path_id: "maxim",
      p_env_cap: INT4_MAX,
      p_bypass_pause: true,
    })) as { data: string | null; error: { message: string } | null };
    expect(eight).toMatchObject({ error: null, data: "no_path" });
    expect(await jobExists(jobId)).toBe(false);

    // The 7-key shape as well, and an 8-key call naming the active path still admits.
    const seven = await admit(supabaseAdmin, user.id, { pathId: "maxim" });
    expect(seven).toMatchObject({ error: null, data: "no_path" });
    const active = await admit(supabaseAdmin, user.id, { pathId: "bread" });
    expect(active).toMatchObject({ error: null, data: "admitted" });
  });

  it("(l) the page's real lookup shows a maintainer the disabled test path and everyone else the public path", async () => {
    // readCloudPathForPage's settings and path reads are otherwise covered only by a
    // stubbed client (impl review 575dca9 F4): a wrong column or table name would
    // silently fall back to the public path and first show up in the hosted smoke.
    await setSettings({ admin_test_path_id: "maxim" });
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const forAdmin = await readCloudPathForPage(supabaseAdmin, { isAdmin: true });
      expect(forAdmin).toEqual({
        shown: { id: "maxim", provider: "replicate-maxim" },
        publicPath: { id: "bread", provider: "replicate" },
        isAdminTest: true,
      });
      const forPublic = await readCloudPathForPage(supabaseAdmin, { isAdmin: false });
      expect(forPublic).toEqual({
        shown: { id: "bread", provider: "replicate" },
        publicPath: { id: "bread", provider: "replicate" },
        isAdminTest: false,
      });
      // The lookup logs only on a failed read: none here.
      expect(errors).not.toHaveBeenCalled();
    } finally {
      errors.mockRestore();
      await setSettings({ admin_test_path_id: null });
    }
  });
});

/** `update_cloud_path` arguments that restate Bread's baseline (a no-op edit). */
function updateBreadArgs(revision = 0): Record<string, unknown> {
  return {
    p_path_id: "bread",
    p_admin: null,
    p_enabled: true,
    p_activate: false,
    p_daily_cap: null,
    p_monthly_cap: null,
    p_daily_budget_usd: null,
    p_monthly_budget_usd: null,
    p_est_cost_usd: 0.0011,
    p_expected_revision: revision,
  };
}

async function pathRevision(id: string): Promise<number> {
  const { data, error } = await supabaseAdmin.from("cloud_paths").select("revision").eq("id", id).single();
  if (error) throw new Error(error.message);
  return data.revision as number;
}

/**
 * FR-014 at the CONCURRENT boundary — the claim the whole gate exists for.
 *
 * Distinct claims, deliberately not merged. The 2026-08 racy code would have
 * passed a "the cap is checked" assertion, which is how the race survived three
 * slices.
 *
 * Calibrated on 2026-12-02 against a deliberately lock-less build of the
 * CURRENT text-returning `admit_cloud_job` (migration 20261127120000 with the
 * `pg_advisory_xact_lock` line removed, nothing else changed), applied to the
 * local stack and then restored by `supabase db reset`:
 *
 *   | oracle (RPC-layer, warmed) | lock-less build, 10 runs | real function, 10 runs |
 *   | -------------------------- | ------------------------ | ---------------------- |
 *   | last free count slot       | FAILED 10/10 (3–8 won)   | passed 10/10           |
 *   | last money slot            | FAILED 10/10 (4–8 won)   | passed 10/10           |
 *
 * The S-16 calibration of the boolean function (2026-08-28/29) found the
 * RPC-layer fan-out the only reliable detector; the service-layer one staggers
 * on the signed-URL mint ahead of each RPC and detected a lock-less function in
 * only 7 of 10 rounds, so it and the route-layer test stay corroboration.
 */
describe("FR-014 concurrent admission (guarded write under fan-out)", () => {
  const created: TestUser[] = [];

  afterEach(async () => {
    for (const u of created) {
      await deleteTestUser(u.id);
    }
    created.length = 0;
  });

  async function makeUser(prefix?: string): Promise<TestUser> {
    const u = await createTestUser(prefix);
    created.push(u);
    return u;
  }

  const FANOUT = 8;

  function admitRpc(userId: string, envCap: number, jobId: string) {
    return supabaseAdmin.rpc("admit_cloud_job", {
      p_job_id: jobId,
      p_user_id: userId,
      p_source_path: `${userId}/${jobId}/source.jpg`,
      p_gamma: null,
      p_strength: null,
      p_path_id: null,
      p_env_cap: envCap,
    });
  }

  async function rowsOwnedBy(userId: string): Promise<number> {
    const { count, error } = await supabaseAdmin
      .from("jobs")
      .select("id", { count: "exact", head: true })
      .eq("user_id", userId);
    expect(error).toBeNull();
    return count ?? 0;
  }

  /**
   * Warm the PostgREST connection pool BEFORE measuring. Load-bearing, not
   * hygiene: on a cold pool the first requests open connections one at a time,
   * which staggers the fan-out and makes even a lock-less function return a
   * single winner — a false pass on the only test that can catch a non-atomic
   * admission. `p_env_cap = 0` answers `paused` before any table, so warming
   * cannot move the usage measured afterwards. The warm-up is asserted: a
   * silently failing warm-up would leave the pool cold with nothing saying so.
   */
  async function warmPool(userId: string): Promise<void> {
    const warmup = await Promise.all(Array.from({ length: FANOUT }, () => admitRpc(userId, 0, crypto.randomUUID())));
    expect(warmup.filter((r) => r.error !== null)).toHaveLength(0);
    expect(warmup.filter((r) => r.data === "paused")).toHaveLength(FANOUT);
  }

  it("admits exactly one of 8 simultaneous admissions at the last free count slot (atomicity oracle)", async () => {
    const user = await makeUser("fanout-rpc");
    await warmPool(user.id);

    const { global } = await readUsage();
    // Exactly one slot left: `count >= cap` must reject everything after the winner.
    await setSettings({ global_daily_cap: global.day.jobs + 1 });

    const jobIds = Array.from({ length: FANOUT }, () => crypto.randomUUID());
    const results = await Promise.all(jobIds.map((jobId) => admitRpc(user.id, INT4_MAX, jobId)));

    expect(results.filter((r) => r.error !== null)).toHaveLength(0);
    // THE oracle. Against the lock-less build this read 3 to 8, in 10 of 10 runs.
    expect(results.filter((r) => r.data === "admitted")).toHaveLength(1);
    expect(results.filter((r) => r.data === "daily_cap")).toHaveLength(FANOUT - 1);
    // …and the losers wrote nothing. The row count is the invariant, not the
    // return value. Scoped to this test's own user.
    expect(await rowsOwnedBy(user.id)).toBe(1);
  });

  it("admits exactly one of 8 simultaneous admissions at the last money slot (money oracle)", async () => {
    const user = await makeUser("fanout-money");
    await warmPool(user.id);

    await setPath("bread", { est_cost_usd: "0.0500" });
    const usd = usdUnits((await readUsage()).global.day.usd);
    // Exactly one estimate of room under the daily budget; counts stay ample.
    await setSettings({ global_daily_budget_usd: usdString(usd + 500n) });

    const jobIds = Array.from({ length: FANOUT }, () => crypto.randomUUID());
    const results = await Promise.all(jobIds.map((jobId) => admitRpc(user.id, INT4_MAX, jobId)));

    expect(results.filter((r) => r.error !== null)).toHaveLength(0);
    // Against the lock-less build this read 4 to 8, in 10 of 10 runs.
    expect(results.filter((r) => r.data === "admitted")).toHaveLength(1);
    expect(results.filter((r) => r.data === "daily_budget")).toHaveLength(FANOUT - 1);
    expect(await rowsOwnedBy(user.id)).toBe(1);
  });

  it("admits at most one of 8 simultaneous createPhotoJob calls (service composition)", async () => {
    const user = await makeUser("fanout-service");
    const { global } = await readUsage();
    await setSettings({ global_daily_cap: global.day.jobs + 1 });

    const results = await Promise.all(
      Array.from({ length: FANOUT }, () =>
        createPhotoJob(supabaseAdmin, {
          userId: user.id,
          fileExtension: "jpg",
          mimeType: "image/jpeg",
          envCap: INT4_MAX,
          pathId: "bread",
          bypassPause: false,
          allowTestPath: false,
        }),
      ),
    );

    // What this proves: `createPhotoJob` routes admission through the guarded
    // write and hands back `{ rejected }` — not a job with no row — for every
    // loser. The atomicity claim belongs to the RPC-layer oracle above.
    expect(results.filter((r) => !("rejected" in r))).toHaveLength(1);
    expect(results.filter((r) => "rejected" in r && r.rejected === "daily_cap")).toHaveLength(FANOUT - 1);
    expect(await rowsOwnedBy(user.id)).toBe(1);
  });

  it("returns exactly one 200 and seven 429s for 8 simultaneous route calls (outcome composition)", async () => {
    const user = await makeUser("fanout-route");
    const { global } = await readUsage();
    await setSettings({ global_daily_cap: global.day.jobs + 1 });

    const responses = await Promise.all(
      Array.from({ length: FANOUT }, () =>
        createCloudJobResponse({
          user: { id: user.id },
          request: new Request("https://example.test/api/enhance/cloud/create-job", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ fileExtension: "jpg", mimeType: "image/jpeg", pathId: "bread" }),
          }),
          admin: supabaseAdmin,
          envCap: undefined,
          admins: parseAdminIds(undefined),
        }),
      ),
    );
    const statuses = responses.map((r) => r.status);

    // Every request now reaches the database gate (there is no JS pre-check), so
    // every loser gets the cap contract from the guarded write itself.
    expect(statuses.filter((status) => status === 200)).toHaveLength(1);
    expect(statuses.filter((status) => status === 429)).toHaveLength(FANOUT - 1);
    expect(await rowsOwnedBy(user.id)).toBe(1);
    const bodies = await Promise.all(
      responses.filter((r) => r.status === 429).map((r) => r.json() as Promise<{ error?: { code?: string } }>),
    );
    for (const body of bodies) {
      expect(body.error?.code).toBe("daily_cap_reached");
    }
  });
});

describe("create-job route on the database policy", () => {
  const created: TestUser[] = [];

  afterEach(async () => {
    for (const u of created) {
      await deleteTestUser(u.id);
    }
    created.length = 0;
  });

  async function makeUser(prefix?: string): Promise<TestUser> {
    const u = await createTestUser(prefix);
    created.push(u);
    return u;
  }

  function submit(userId: string, envCap: number | undefined): Promise<Response> {
    return createCloudJobResponse({
      user: { id: userId },
      request: new Request("https://example.test/api/enhance/cloud/create-job", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fileExtension: "jpg", mimeType: "image/jpeg", pathId: "bread" }),
      }),
      admin: supabaseAdmin,
      envCap,
      admins: parseAdminIds(undefined),
    });
  }

  it("with the env override unset, a DB daily cap above the old default of 50 admits; a lower env ceiling rejects", async () => {
    const user = await makeUser("route-env-unset");
    const { global } = await readUsage();
    // At least 50 counted jobs today, so the old env default of 50 would reject.
    if (global.day.jobs < 50) await seedJobs(user.id, 50 - global.day.jobs);
    const today = (await readUsage()).global.day.jobs;
    expect(today).toBeGreaterThanOrEqual(50);
    await setSettings({ global_daily_cap: today + 1 });

    const capped = await submit(user.id, today);
    expect(capped.status).toBe(429);
    expect(((await capped.json()) as { error?: { code?: string } }).error?.code).toBe("daily_cap_reached");

    const res = await submit(user.id, undefined);
    expect(res.status).toBe(200);
  });

  it("a service-role edit that lowers the daily cap to current usage makes the next route call return 429", async () => {
    const user = await makeUser("route-edit");
    expect((await submit(user.id, undefined)).status).toBe(200);

    await setSettings({ global_daily_cap: (await readUsage()).global.day.jobs });

    const res = await submit(user.id, undefined);
    expect(res.status).toBe(429);
    expect(((await res.json()) as { error?: { code?: string } }).error?.code).toBe("daily_cap_reached");
  });

  it("reclaims a stale unclaimed job and its source before checking the daily cap", async () => {
    const user = await makeUser("route-reclaim-before-cap");
    const stale = await admit(supabaseAdmin, user.id);
    expect(stale).toMatchObject({ error: null, data: "admitted" });

    const sourceDir = `${user.id}/${stale.jobId}`;
    const bucket = supabaseAdmin.storage.from(PHOTOS_BUCKET);
    const uploaded = await bucket.upload(`${sourceDir}/source.jpg`, tinyJpegPayload(), { contentType: "image/jpeg" });
    expect(uploaded.error).toBeNull();

    const usage = await readUsage();
    await setSettings({ global_daily_cap: usage.global.day.jobs });
    // Let the owner sweep see a two-hour-old job while the DB admission clock
    // still counts the row in today's window. This also works just after UTC midnight.
    const clock = vi.spyOn(Date, "now").mockReturnValue(Date.parse(usage.as_of) + 2 * 60 * 60 * 1000);
    let response: Response;
    try {
      response = await submit(user.id, undefined);
    } finally {
      clock.mockRestore();
    }

    expect(response.status).toBe(200);
    const reclaimed = await supabaseAdmin.from("jobs").select("status,error_code").eq("id", stale.jobId).single();
    expect(reclaimed).toMatchObject({ error: null, data: { status: "failed", error_code: "abandoned" } });
    const sources = await bucket.list(sourceDir);
    expect(sources).toMatchObject({ error: null, data: [] });
  });

  it("maps a monthly limit to 429 monthly_cap_reached and the DB pause to 503 cloud_paused", async () => {
    const user = await makeUser("route-monthly");
    await setSettings({ global_monthly_cap: 0 });
    const monthly = await submit(user.id, undefined);
    expect(monthly.status).toBe(429);
    expect(((await monthly.json()) as { error?: { code?: string } }).error?.code).toBe("monthly_cap_reached");

    await setSettings({ global_monthly_cap: 1_000_000, paused: true });
    const paused = await submit(user.id, undefined);
    expect(paused.status).toBe(503);
    expect(((await paused.json()) as { error?: { code?: string } }).error?.code).toBe("cloud_paused");
  });
});

describe("owner admin panel on the live policy (cloud-admin handler + update_cloud_path)", () => {
  const created: TestUser[] = [];
  const TEMP = "it-admin-temp";

  afterEach(async () => {
    // Bread back as the one active, enabled path BEFORE the temporary path goes.
    await applyPolicy(BASELINE_SETTINGS);
    await privilegedQuery(`delete from public.jobs where path_id = '${TEMP}'`);
    await privilegedQuery(`delete from public.cloud_paths where id = '${TEMP}'`);
    for (const u of created) {
      await deleteTestUser(u.id);
    }
    created.length = 0;
  });

  async function makeUser(prefix?: string): Promise<TestUser> {
    const u = await createTestUser(prefix);
    created.push(u);
    return u;
  }

  /** A temporary enabled, inactive path with no jobs (privileged: service_role cannot insert paths). */
  async function createTempPath(): Promise<void> {
    await privilegedQuery(
      "insert into public.cloud_paths (id, label, enabled, is_active, est_cost_usd) " +
        `values ('${TEMP}', 'Admin temp', true, false, 0.0011) on conflict (id) do nothing`,
    );
  }

  function adminInput(adminId: string, body: unknown) {
    return {
      user: { id: adminId },
      admins: parseAdminIds(adminId),
      request: new Request("https://example.test/api/admin/x", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      }),
      admin: supabaseAdmin,
      envCap: undefined,
    };
  }

  function submit(userId: string): Promise<Response> {
    return createCloudJobResponse({
      user: { id: userId },
      request: new Request("https://example.test/api/enhance/cloud/create-job", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fileExtension: "jpg", mimeType: "image/jpeg", pathId: "bread" }),
      }),
      admin: supabaseAdmin,
      envCap: undefined,
      admins: parseAdminIds(undefined),
    });
  }

  /** The complete path form for `update_cloud_path`, from Bread's baseline. */
  function pathArgs(id: string, revision: number, overrides: Record<string, unknown> = {}): Record<string, unknown> {
    return {
      p_path_id: id,
      p_admin: null,
      p_enabled: true,
      p_activate: false,
      p_daily_cap: null,
      p_monthly_cap: null,
      p_daily_budget_usd: null,
      p_monthly_budget_usd: null,
      p_est_cost_usd: "0.0011",
      p_expected_revision: revision,
      ...overrides,
    };
  }

  async function pathRows(): Promise<Record<string, unknown>[]> {
    const { data, error } = await supabaseAdmin
      .from("cloud_paths")
      .select(
        "id, revision, enabled, is_active, daily_cap, monthly_cap, daily_budget_usd::text, monthly_budget_usd::text, est_cost_usd::text, updated_at, updated_by",
      )
      .order("id");
    expect(error).toBeNull();
    return data as Record<string, unknown>[];
  }

  interface RpcResult {
    data: unknown;
    error: { message: string } | null;
  }

  /**
   * Fire two path edits at once, alternating which request leaves first on
   * each round so both serialization orders are exercised — sent in a fixed
   * order, the first request nearly always wins the lock.
   */
  async function race(
    first: () => PromiseLike<RpcResult>,
    second: () => PromiseLike<RpcResult>,
    round: number,
  ): Promise<[RpcResult, RpcResult]> {
    if (round % 2 === 0) return Promise.all([first(), second()]);
    const [b, a] = await Promise.all([second(), first()]);
    return [a, b];
  }

  /** The active-path invariant the panel must never break: exactly one active path, and it is enabled. */
  async function expectOneActiveEnabledPath(): Promise<string> {
    const active = (await pathRows()).filter((r) => r.is_active === true);
    expect(active).toHaveLength(1);
    expect(active[0].enabled).toBe(true);
    return active[0].id as string;
  }

  it("a settings write through the handler changes admission and records the session uuid", async () => {
    const owner = await makeUser("admin-settings");
    const user = await makeUser("admin-settings-submitter");
    expect((await submit(user.id)).status).toBe(200);

    const today = (await readUsage()).global.day.jobs;
    const { settings } = await loadCloudAdminState(supabaseAdmin, undefined);
    const res = await updateCloudSettingsResponse(
      adminInput(owner.id, {
        expected_revision: settings.revision,
        paused: false,
        global_daily_cap: today,
        global_monthly_cap: 1_000_000,
        global_daily_budget_usd: null,
        global_monthly_budget_usd: "12.3456",
        admin_test_path_id: null,
      }),
    );
    expect(res.status).toBe(200);
    const state = (await res.json()) as CloudAdminState;
    expect(state.settings).toMatchObject({
      global_daily_cap: today,
      global_monthly_budget_usd: "12.3456",
      updated_by: owner.id,
    });

    const after = await submit(user.id);
    expect(after.status).toBe(429);
    expect(((await after.json()) as { error?: { code?: string } }).error?.code).toBe("daily_cap_reached");
  });

  it("rejects an older global cap edit and keeps the newer pause in force", async () => {
    const owner = await makeUser("admin-stale-global");
    const { settings } = await loadCloudAdminState(supabaseAdmin, undefined);
    const original = {
      expected_revision: settings.revision,
      paused: settings.paused,
      global_daily_cap: settings.global_daily_cap,
      global_monthly_cap: settings.global_monthly_cap,
      global_daily_budget_usd: settings.global_daily_budget_usd,
      global_monthly_budget_usd: settings.global_monthly_budget_usd,
      admin_test_path_id: settings.admin_test_path_id,
    };
    const pause = await updateCloudSettingsResponse(adminInput(owner.id, { ...original, paused: true }));
    expect(pause.status).toBe(200);
    const paused = ((await pause.json()) as CloudAdminState).settings;
    expect(paused).toMatchObject({ paused: true, revision: settings.revision + 1 });

    const stale = await updateCloudSettingsResponse(adminInput(owner.id, { ...original, global_daily_cap: 2 }));
    expect(stale.status).toBe(409);
    expect(await stale.json()).toMatchObject({ error: { code: "stale_policy" } });
    expect((await loadCloudAdminState(supabaseAdmin, undefined)).settings).toEqual(paused);
    expect((await submit(owner.id)).status).toBe(503);
  });

  it("an admin test path is set and cleared through the handler, disabled path included; an unknown id is a 400 and changes nothing", async () => {
    const owner = await makeUser("admin-test-path");
    const { settings } = await loadCloudAdminState(supabaseAdmin, undefined);
    const form = {
      expected_revision: settings.revision,
      paused: settings.paused,
      global_daily_cap: settings.global_daily_cap,
      global_monthly_cap: settings.global_monthly_cap,
      global_daily_budget_usd: settings.global_daily_budget_usd,
      global_monthly_budget_usd: settings.global_monthly_budget_usd,
    };

    // The real foreign key, through the handler: a readable 400, and the row is untouched.
    const unknown = await updateCloudSettingsResponse(
      adminInput(owner.id, { ...form, admin_test_path_id: "no-such-path" }),
    );
    expect(unknown.status).toBe(400);
    expect(await unknown.json()).toEqual({
      error: { code: "unknown_path", message: "There is no Cloud AI path with that id." },
    });
    expect((await loadCloudAdminState(supabaseAdmin, undefined)).settings).toEqual(settings);

    // MAXIM stays disabled, and is still accepted as the test path.
    const set = await updateCloudSettingsResponse(adminInput(owner.id, { ...form, admin_test_path_id: "maxim" }));
    expect(set.status).toBe(200);
    const saved = ((await set.json()) as CloudAdminState).settings;
    expect(saved).toMatchObject({ admin_test_path_id: "maxim", updated_by: owner.id });
    const { data: maxim } = await supabaseAdmin
      .from("cloud_paths")
      .select("enabled, is_active")
      .eq("id", "maxim")
      .single();
    expect(maxim).toEqual({ enabled: false, is_active: false });

    const cleared = await updateCloudSettingsResponse(
      adminInput(owner.id, { ...form, expected_revision: saved.revision, admin_test_path_id: null }),
    );
    expect(cleared.status).toBe(200);
    expect(((await cleared.json()) as CloudAdminState).settings.admin_test_path_id).toBeNull();
  });

  it("a path write through the handler changes admission, keeps the estimate exact and records the session uuid", async () => {
    const owner = await makeUser("admin-path");
    const user = await makeUser("admin-path-submitter");

    const res = await updateCloudPathResponse(
      adminInput(owner.id, {
        id: "bread",
        expected_revision: await pathRevision("bread"),
        enabled: true,
        activate: false,
        daily_cap: 0,
        monthly_cap: null,
        daily_budget_usd: null,
        monthly_budget_usd: "7.0001",
        est_cost_usd: "0.0123",
      }),
    );
    expect(res.status).toBe(200);
    const bread = (await pathRows()).find((r) => r.id === "bread");
    expect(bread).toMatchObject({
      daily_cap: 0,
      monthly_budget_usd: "7.0001",
      est_cost_usd: "0.0123",
      updated_by: owner.id,
    });

    const after = await submit(user.id);
    expect(after.status).toBe(429);
    expect(((await after.json()) as { error?: { code?: string } }).error?.code).toBe("daily_cap_reached");
  });

  it("rejects an older path edit and preserves the newer cap and audit fields", async () => {
    const owner = await makeUser("admin-stale-path");
    const original = {
      id: "bread",
      expected_revision: await pathRevision("bread"),
      enabled: true,
      activate: false,
      daily_cap: 0,
      monthly_cap: null,
      daily_budget_usd: null,
      monthly_budget_usd: null,
      est_cost_usd: "0.0011",
    };
    expect((await updateCloudPathResponse(adminInput(owner.id, original))).status).toBe(200);
    const saved = (await pathRows()).find((r) => r.id === "bread");
    expect(saved).toMatchObject({ daily_cap: 0, revision: original.expected_revision + 1, updated_by: owner.id });

    const stale = await updateCloudPathResponse(adminInput(owner.id, { ...original, daily_cap: null }));
    expect(stale.status).toBe(409);
    expect(await stale.json()).toMatchObject({ error: { code: "stale_policy" } });
    expect((await pathRows()).find((r) => r.id === "bread")).toEqual(saved);
  });

  it("a rejected path edit leaves caps, estimate, flags and audit fields intact", async () => {
    const owner = await makeUser("admin-reject");
    const before = (await pathRows()).find((r) => r.id === "bread");

    // Disabling the ACTIVE path, with every other field changed too.
    const res = await updateCloudPathResponse(
      adminInput(owner.id, {
        id: "bread",
        expected_revision: await pathRevision("bread"),
        enabled: false,
        activate: false,
        daily_cap: 1,
        monthly_cap: 2,
        daily_budget_usd: "3",
        monthly_budget_usd: "4",
        est_cost_usd: "5",
      }),
    );
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error?: { code?: string } }).error?.code).toBe("active_path_must_stay_enabled");
    expect((await pathRows()).find((r) => r.id === "bread")).toEqual(before);

    const unknown = await updateCloudPathResponse(
      adminInput(owner.id, {
        id: "no-such-path",
        expected_revision: 0,
        enabled: true,
        activate: true,
        daily_cap: null,
        monthly_cap: null,
        daily_budget_usd: null,
        monthly_budget_usd: null,
        est_cost_usd: "0",
      }),
    );
    expect(unknown.status).toBe(400);
    expect(((await unknown.json()) as { error?: { code?: string } }).error?.code).toBe("unknown_path");
  });

  it("activating a disabled path is refused and changes nothing", async () => {
    await createTempPath();
    const before = await pathRows();
    const { data, error } = (await supabaseAdmin.rpc(
      "update_cloud_path",
      pathArgs(TEMP, await pathRevision(TEMP), { p_enabled: false, p_activate: true }),
    )) as { data: unknown; error: { message: string } | null };
    expect(error).toBeNull();
    expect(data).toBe("disabled_path");
    expect(await pathRows()).toEqual(before);
  });

  it("racing an activation against disabling the active path keeps exactly one active, enabled path", async () => {
    await createTempPath();
    for (let round = 0; round < 6; round += 1) {
      await applyPolicy(BASELINE_SETTINGS);
      await setPath(TEMP, { enabled: true, is_active: false });
      const [tempRevision, breadRevision] = await Promise.all([pathRevision(TEMP), pathRevision("bread")]);

      const [activate, disable] = await race(
        () => supabaseAdmin.rpc("update_cloud_path", pathArgs(TEMP, tempRevision, { p_activate: true })),
        () => supabaseAdmin.rpc("update_cloud_path", pathArgs("bread", breadRevision, { p_enabled: false })),
        round,
      );
      expect(activate).toMatchObject({ error: null, data: "updated" });
      expect(disable.error).toBeNull();
      // Disabling Bread either runs first and finds it active, or runs after
      // activation has cleared its active flag and advanced its revision.
      expect(["stale_policy", "active_path_must_stay_enabled"]).toContain(disable.data);

      expect(await expectOneActiveEnabledPath()).toBe(TEMP);
      const bread = (await pathRows()).find((r) => r.id === "bread");
      expect(bread?.enabled).toBe(true);
    }
  });

  it("racing an activation of a path against disabling that same path keeps exactly one active, enabled path", async () => {
    await createTempPath();
    for (let round = 0; round < 6; round += 1) {
      await applyPolicy(BASELINE_SETTINGS);
      await setPath(TEMP, { enabled: true, is_active: false });
      const revision = await pathRevision(TEMP);

      const [activate, disable] = await race(
        () => supabaseAdmin.rpc("update_cloud_path", pathArgs(TEMP, revision, { p_activate: true })),
        () => supabaseAdmin.rpc("update_cloud_path", pathArgs(TEMP, revision, { p_enabled: false })),
        round,
      );
      expect(activate.error).toBeNull();
      expect(disable.error).toBeNull();
      expect([activate.data, disable.data].sort()).toEqual(["stale_policy", "updated"]);
      expect(await expectOneActiveEnabledPath()).toBe(activate.data === "updated" ? TEMP : "bread");
    }
  });

  it("a path's provider defaults to replicate, the panel shows it, and a value outside the CHECK is rejected", async () => {
    await createTempPath(); // inserted without a provider
    const state = await loadCloudAdminState(supabaseAdmin, undefined);
    expect(state.paths.find((p) => p.id === "bread")?.provider).toBe("replicate");
    expect(state.paths.find((p) => p.id === TEMP)?.provider).toBe("replicate");

    const { error } = await supabaseAdmin.from("cloud_paths").update({ provider: "not-a-provider" }).eq("id", TEMP);
    expect(error?.code).toBe("23514");
    const after = await loadCloudAdminState(supabaseAdmin, undefined);
    expect(after.paths.find((p) => p.id === TEMP)?.provider).toBe("replicate");
  });

  it("panel usage matches admission when failed rows carry only the neutral marker", async () => {
    const owner = await makeUser("admin-usage-marker");
    await createTempPath();
    // 3 failed rows claimed for the provider (count) and 2 failed before the claim (do not).
    await privilegedQuery(
      "insert into public.jobs (user_id, status, source_path, path_id, est_cost_usd, provider_called_at) " +
        `select '${owner.id}', 'failed', '${owner.id}/seed/source.jpg', '${TEMP}', 0.0011, now() from generate_series(1, 3)`,
    );
    await privilegedQuery(
      "insert into public.jobs (user_id, status, source_path, path_id, est_cost_usd) " +
        `select '${owner.id}', 'failed', '${owner.id}/seed/source.jpg', '${TEMP}', 0.0011 from generate_series(1, 2)`,
    );
    const state = await loadCloudAdminState(supabaseAdmin, undefined);
    expect(state.usage.paths[TEMP].day).toEqual({ jobs: 3, usd: "0.0033" });

    await setPath("bread", { is_active: false });
    await setPath(TEMP, { is_active: true, daily_cap: 3 });
    expect((await admit(supabaseAdmin, owner.id)).data).toBe("daily_cap");
    await setPath(TEMP, { daily_cap: 4 });
    expect((await admit(supabaseAdmin, owner.id)).data).toBe("admitted");
  });

  it("panel usage matches admission on an empty window and on 1,001 counted rows, with exact decimal totals", async () => {
    const owner = await makeUser("admin-usage");
    await createTempPath();

    const empty = await loadCloudAdminState(supabaseAdmin, undefined);
    expect(empty.usage.paths[TEMP]).toEqual({
      day: { jobs: 0, usd: "0.0000" },
      month: { jobs: 0, usd: "0.0000" },
    });

    // 1,001 rows: more than the Data API's default 1,000-row page, so a total
    // computed from fetched rows would be short. `processing`, not `queued`, so
    // the insert does not fire the enqueue webhook a thousand times.
    await privilegedQuery(
      "insert into public.jobs (user_id, status, source_path, path_id, est_cost_usd) " +
        `select '${owner.id}', 'processing', '${owner.id}/seed/source.jpg', '${TEMP}', 0.0003 from generate_series(1, 1001)`,
    );
    const populated = await loadCloudAdminState(supabaseAdmin, undefined);
    expect(populated.usage.paths[TEMP]).toEqual({
      day: { jobs: 1001, usd: "0.3003" },
      month: { jobs: 1001, usd: "0.3003" },
    });

    // Admission sees the same numbers: TEMP active, its daily cap at the reported count.
    await setPath("bread", { is_active: false });
    await setPath(TEMP, { is_active: true, daily_cap: populated.usage.paths[TEMP].day.jobs });
    expect((await admit(supabaseAdmin, owner.id)).data).toBe("daily_cap");

    // ...and the same money: reported usage + the 0.0011 estimate is exactly the budget.
    const atBudget = usdUnits(populated.usage.paths[TEMP].day.usd) + 11n;
    await setPath(TEMP, { daily_cap: null, daily_budget_usd: usdString(atBudget - 1n) });
    expect((await admit(supabaseAdmin, owner.id)).data).toBe("daily_budget");
    await setPath(TEMP, { daily_budget_usd: usdString(atBudget) });
    expect((await admit(supabaseAdmin, owner.id)).data).toBe("admitted");
  });
});

describe("sweepAbandonedSourcesGlobally (Risk #5 retention reaper, real storage)", () => {
  const created: TestUser[] = [];

  // Threshold large enough to make a pass a no-op for fresh test artifacts, so
  // each test exercises ONE pass in isolation (the reaper is global, no scoping):
  //  - disable the flip pass with a far-past stale threshold (nothing is that old);
  //  - disable the delete pass with a far-past retention (no fresh source qualifies).
  // 1 year in ms; retentionMs/1000 stays within the RPC's int4 `older_than_seconds`.
  const ONE_YEAR_MS = 365 * 24 * 60 * 60 * 1000;

  afterEach(async () => {
    for (const u of created) {
      await deleteTestUser(u.id);
    }
    created.length = 0;
  });

  async function makeUser(prefix?: string): Promise<TestUser> {
    const u = await createTestUser(prefix);
    created.push(u);
    return u;
  }

  async function uploadSource(userId: string): Promise<{ jobId: string }> {
    const job = await createJobOrThrow({ userId, fileExtension: "jpg", mimeType: "image/jpeg" });
    const put = await fetch(job.uploadUrl, {
      method: "PUT",
      headers: { "Content-Type": "image/jpeg" },
      body: tinyJpegPayload() as BodyInit,
    });
    expect(put.status).toBeGreaterThanOrEqual(200);
    expect(put.status).toBeLessThan(300);
    return { jobId: job.jobId };
  }

  async function sourceExists(userId: string, jobId: string): Promise<boolean> {
    const { data } = await supabaseAdmin.storage.from(PHOTOS_BUCKET).list(`${userId}/${jobId}`);
    return data?.some((f) => f.name === "source.jpg") ?? false;
  }

  it("deletes a lingering source object (retentionMs:0), flip pass disabled", async () => {
    const user = await makeUser("reap-del");
    const { jobId } = await uploadSource(user.id);
    expect(await sourceExists(user.id, jobId)).toBe(true);

    // retentionMs:0 → every existing source is past-window; staleMs far past → no flip.
    const result = await sweepAbandonedSourcesGlobally(supabaseAdmin, {
      retentionMs: 0,
      staleMs: ONE_YEAR_MS,
      resultRetentionMs: ONE_YEAR_MS,
    });

    expect(await sourceExists(user.id, jobId)).toBe(false);
    expect(result.deleted).toBeGreaterThanOrEqual(1);
  });

  it("leaves a fresh source object in place when retentionMs exceeds its age", async () => {
    const user = await makeUser("reap-keep");
    const { jobId } = await uploadSource(user.id);

    // 1-year retention → a seconds-old source is NOT yet an orphan; flip disabled.
    await sweepAbandonedSourcesGlobally(supabaseAdmin, {
      retentionMs: ONE_YEAR_MS,
      staleMs: ONE_YEAR_MS,
      resultRetentionMs: ONE_YEAR_MS,
    });

    expect(await sourceExists(user.id, jobId)).toBe(true);
  });

  it("flips a stale non-terminal job to failed('abandoned') but SPARES a fresh one (don't reap live jobs)", async () => {
    const user = await makeUser("reap-flip");
    const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();

    // Seed two processing rows with source_paths that were never uploaded (so the
    // delete pass — which reads real storage — leaves them alone): one backdated
    // 2h (must be reclaimed) and one created NOW (an in-flight job that must NOT be).
    const { data: staleRow, error: staleErr } = await supabaseAdmin
      .from("jobs")
      .insert({
        user_id: user.id,
        status: "processing",
        source_path: `${user.id}/never-uploaded-stale/source.jpg`,
        created_at: twoHoursAgo,
      })
      .select("id")
      .single();
    expect(staleErr).toBeNull();
    const staleJobId = (staleRow as { id: string }).id;

    const { data: freshRow, error: freshErr } = await supabaseAdmin
      .from("jobs")
      .insert({
        user_id: user.id,
        status: "processing",
        source_path: `${user.id}/never-uploaded-fresh/source.jpg`,
      })
      .select("id")
      .single();
    expect(freshErr).toBeNull();
    const freshJobId = (freshRow as { id: string }).id;

    // staleMs 1h → only the 2h-old row is past the threshold; retentionMs 1yr → delete pass no-op.
    const result = await sweepAbandonedSourcesGlobally(supabaseAdmin, {
      staleMs: 60 * 60 * 1000,
      retentionMs: ONE_YEAR_MS,
      resultRetentionMs: ONE_YEAR_MS,
    });
    expect(result.flipped).toBeGreaterThanOrEqual(1);

    // The stale row is reclaimed …
    const { data: stale } = await supabaseAdmin
      .from("jobs")
      .select("status, error_code, completed_at")
      .eq("id", staleJobId)
      .single();
    expect(stale?.status).toBe("failed");
    expect(stale?.error_code).toBe("abandoned");
    expect(stale?.completed_at).not.toBeNull();

    // … but the fresh, still-in-flight row is left untouched (pins the threshold
    // direction: a `-`→`+` regression would reap every live job).
    const { data: fresh } = await supabaseAdmin.from("jobs").select("status").eq("id", freshJobId).single();
    expect(fresh?.status).toBe("processing");
  });

  // Result retention (change `sunburst-beta-privacy`): pass 3 deletes `result.*`
  // objects past the window, status-agnostic, and never touches `source.*`.
  async function uploadResult(userId: string, jobId: string): Promise<string> {
    const path = `${userId}/${jobId}/result.a1.jpg`;
    const { error } = await supabaseAdmin.storage
      .from(PHOTOS_BUCKET)
      .upload(path, tinyJpegPayload(), { contentType: "image/jpeg", upsert: true });
    expect(error).toBeNull();
    return path;
  }

  async function objectExists(userId: string, jobId: string, name: string): Promise<boolean> {
    const { data } = await supabaseAdmin.storage.from(PHOTOS_BUCKET).list(`${userId}/${jobId}`);
    return data?.some((f) => f.name === name) ?? false;
  }

  it("deletes a result object past the result window (resultRetentionMs:0), other passes disabled", async () => {
    const user = await makeUser("reap-res-del");
    const { jobId } = await uploadSource(user.id);
    await uploadResult(user.id, jobId);

    const result = await sweepAbandonedSourcesGlobally(supabaseAdmin, {
      retentionMs: ONE_YEAR_MS,
      staleMs: ONE_YEAR_MS,
      resultRetentionMs: 0,
    });

    expect(await objectExists(user.id, jobId, "result.a1.jpg")).toBe(false);
    expect(result.resultsDeleted).toBeGreaterThanOrEqual(1);
    // The result pass never touches the job's source object.
    expect(await sourceExists(user.id, jobId)).toBe(true);
  });

  it("leaves a fresh result object in place when resultRetentionMs exceeds its age", async () => {
    const user = await makeUser("reap-res-keep");
    const { jobId } = await uploadSource(user.id);
    await uploadResult(user.id, jobId);

    await sweepAbandonedSourcesGlobally(supabaseAdmin, {
      retentionMs: ONE_YEAR_MS,
      staleMs: ONE_YEAR_MS,
      resultRetentionMs: ONE_YEAR_MS,
    });

    expect(await objectExists(user.id, jobId, "result.a1.jpg")).toBe(true);
  });

  it("deletes a stale result even when its job row is gone (status-agnostic)", async () => {
    const user = await makeUser("reap-res-orphan");
    const orphanJobId = crypto.randomUUID();
    await uploadResult(user.id, orphanJobId);

    await sweepAbandonedSourcesGlobally(supabaseAdmin, {
      retentionMs: ONE_YEAR_MS,
      staleMs: ONE_YEAR_MS,
      resultRetentionMs: 0,
    });

    expect(await objectExists(user.id, orphanJobId, "result.a1.jpg")).toBe(false);
  });
});

/**
 * Risk #4 (IDOR) at the route-core boundary. The timeout route is the only
 * user-facing endpoint that accepts a client-supplied `jobId`. We drive its
 * env-free core (`failTimedOutJobResponse`) with the real service-role admin
 * client and two real users: the route MUST resolve ownership from the session
 * user (never the body), so user B supplying user A's `jobId` flips nothing and
 * leaves A's row untouched. Helper-in-isolation is already pinned in
 * photo-job-helpers.test.ts; this proves the ROUTE picks the owner-scoped helper
 * against a real RLS-bypassing write (service-role bypasses RLS, so only a real
 * row proves the `.eq("user_id")` filter has teeth).
 *
 * A self-contained top-level describe with its own makeUser/created/afterEach,
 * matching the sibling-describe pattern in this file (each block owns its
 * teardown so test users + storage never leak across runs).
 */
describe("POST /api/enhance/cloud/timeout — cross-user IDOR (route boundary)", () => {
  const created: TestUser[] = [];

  afterEach(async () => {
    for (const u of created) {
      await deleteTestUser(u.id);
    }
    created.length = 0;
  });

  async function makeUser(prefix?: string): Promise<TestUser> {
    const u = await createTestUser(prefix);
    created.push(u);
    return u;
  }

  function timeoutRequest(jobId: string): Request {
    return new Request("https://example.test/api/enhance/cloud/timeout", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jobId }),
    });
  }

  async function insertProcessingJob(ownerId: string): Promise<string> {
    const jobId = crypto.randomUUID();
    const { error } = await withGatewayRetry(() =>
      supabaseAdmin.from("jobs").insert({
        id: jobId,
        user_id: ownerId,
        status: "processing",
        source_path: `${ownerId}/${jobId}/source.jpg`,
      }),
    );
    expect(error).toBeNull();
    return jobId;
  }

  it("user B supplying user A's jobId flips nothing and leaves A's row untouched", async () => {
    const a = await makeUser("idor-a");
    const b = await makeUser("idor-b");
    const jobId = await insertProcessingJob(a.id);

    // B (authenticated) targets A's job via the route core.
    const res = await failTimedOutJobResponse({
      user: { id: b.id },
      request: timeoutRequest(jobId),
      admin: supabaseAdmin,
    });

    // Live contract: a foreign/non-matching jobId is a silent no-op, not 403/404.
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ flipped: false });

    // A's row is provably unmutated.
    const { data: row, error } = await supabaseAdmin
      .from("jobs")
      .select("status, error_code, completed_at")
      .eq("id", jobId)
      .single();
    expect(error).toBeNull();
    expect(row?.status).toBe("processing");
    expect(row?.error_code).toBeNull();
    expect(row?.completed_at).toBeNull();
  });

  it("user A timing out their OWN job flips it to failed (positive control)", async () => {
    const a = await makeUser("idor-owner");
    const jobId = await insertProcessingJob(a.id);

    // Owner's own call must succeed — proves the test isn't trivially green
    // (the no-op above is genuine cross-user denial, not a broken route).
    // NB: the flip fires deleteJobSource on a never-uploaded source object; that
    // is a benign best-effort no-op (a console.warn), not a failure.
    const res = await failTimedOutJobResponse({
      user: { id: a.id },
      request: timeoutRequest(jobId),
      admin: supabaseAdmin,
    });

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ flipped: true });

    const { data: row, error } = await supabaseAdmin
      .from("jobs")
      .select("status, error_code, error_message")
      .eq("id", jobId)
      .single();
    expect(error).toBeNull();
    expect(row?.status).toBe("failed");
    expect(row?.error_code).toBe("timeout");
    expect(row?.error_message).toBe(JOB_FAILURE_RECORD.timeout);
  });
});

/**
 * Risk #4 (IDOR) + flip semantics at the CANCEL route-core boundary
 * (change `cloud-job-cancel`, Phase 1). Like `/timeout`, the cancel route accepts
 * a client-supplied `jobId` and mutates it through the RLS-bypassing service-role
 * client, so only a real row proves the `.eq("user_id")` guard has teeth (lesson:
 * client-supplied ids route through owner-scoped mutations — a stub can't catch a
 * regression to an id-only helper). Mirrors the timeout IDOR block above, plus the
 * cancel-specific assertions: the owner flip persists `failed`/`error_code:"canceled"`
 * and deletes the source, and an already-terminal row is a no-op.
 */
describe("POST /api/enhance/cloud/cancel — cross-user IDOR + flip (route boundary)", () => {
  const created: TestUser[] = [];

  afterEach(async () => {
    for (const u of created) {
      await deleteTestUser(u.id);
    }
    created.length = 0;
  });

  async function makeUser(prefix?: string): Promise<TestUser> {
    const u = await createTestUser(prefix);
    created.push(u);
    return u;
  }

  function cancelRequest(jobId: string): Request {
    return new Request("https://example.test/api/enhance/cloud/cancel", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jobId }),
    });
  }

  async function insertProcessingJob(ownerId: string): Promise<string> {
    const jobId = crypto.randomUUID();
    const { error } = await withGatewayRetry(() =>
      supabaseAdmin.from("jobs").insert({
        id: jobId,
        user_id: ownerId,
        status: "processing",
        source_path: `${ownerId}/${jobId}/source.jpg`,
      }),
    );
    expect(error).toBeNull();
    return jobId;
  }

  async function sourceExists(userId: string, jobId: string): Promise<boolean> {
    const { data } = await supabaseAdmin.storage.from(PHOTOS_BUCKET).list(`${userId}/${jobId}`);
    return data?.some((f) => f.name === "source.jpg") ?? false;
  }

  it("user B supplying user A's jobId cancels nothing and leaves A's row untouched", async () => {
    const a = await makeUser("cancel-idor-a");
    const b = await makeUser("cancel-idor-b");
    const jobId = await insertProcessingJob(a.id);

    // B (authenticated) targets A's job via the route core.
    const res = await cancelCloudJobResponse({
      user: { id: b.id },
      request: cancelRequest(jobId),
      admin: supabaseAdmin,
      edge: null,
    });

    // Live contract: a foreign/non-matching jobId is a silent no-op, not 403/404.
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ canceled: false });

    // A's row is provably unmutated.
    const { data: row, error } = await supabaseAdmin
      .from("jobs")
      .select("status, error_code, completed_at")
      .eq("id", jobId)
      .single();
    expect(error).toBeNull();
    expect(row?.status).toBe("processing");
    expect(row?.error_code).toBeNull();
    expect(row?.completed_at).toBeNull();
  });

  it("user A canceling their OWN in-flight job flips it to failed('canceled') and deletes the source", async () => {
    const a = await makeUser("cancel-owner");

    // Real job + uploaded source so the source-delete on cancel is provable.
    const job = await createJobOrThrow({ userId: a.id, fileExtension: "jpg", mimeType: "image/jpeg" });
    const put = await fetch(job.uploadUrl, {
      method: "PUT",
      headers: { "Content-Type": "image/jpeg" },
      body: tinyJpegPayload() as BodyInit,
    });
    expect(put.status).toBeGreaterThanOrEqual(200);
    expect(put.status).toBeLessThan(300);
    // Move to `processing` — a cancelable in-flight state.
    const claimed = await claimJobForProcessing(supabaseAdmin, job.jobId);
    expect(claimed?.id).toBe(job.jobId);
    expect(await sourceExists(a.id, job.jobId)).toBe(true);

    const res = await cancelCloudJobResponse({
      user: { id: a.id },
      request: cancelRequest(job.jobId),
      admin: supabaseAdmin,
      edge: null,
    });

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ canceled: true });

    // Persisted terminal state: failed + the distinct cancel error_code/message.
    const { data: row, error } = await supabaseAdmin
      .from("jobs")
      .select("status, error_code, error_message, completed_at")
      .eq("id", job.jobId)
      .single();
    expect(error).toBeNull();
    expect(row?.status).toBe("failed");
    expect(row?.error_code).toBe("canceled");
    expect(row?.error_message).toBe(JOB_FAILURE_RECORD.canceled);
    expect(row?.completed_at).not.toBeNull();

    // Source object is gone.
    expect(await sourceExists(a.id, job.jobId)).toBe(false);
  });

  it("canceling an already-terminal job is a no-op (canceled:false, row unchanged)", async () => {
    const a = await makeUser("cancel-terminal");
    const jobId = await insertProcessingJob(a.id);

    // The job already succeeded when the cancel arrives (race): the guard
    // (.in status [queued,processing]) must not resurrect or overwrite it.
    await supabaseAdmin
      .from("jobs")
      .update({ status: "succeeded", result_path: `${a.id}/${jobId}/result.jpg` })
      .eq("id", jobId);

    const res = await cancelCloudJobResponse({
      user: { id: a.id },
      request: cancelRequest(jobId),
      admin: supabaseAdmin,
      edge: null,
    });

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ canceled: false });

    const { data: row } = await supabaseAdmin.from("jobs").select("status, error_code").eq("id", jobId).single();
    expect(row?.status).toBe("succeeded");
    expect(row?.error_code).toBeNull();
  });
});

describe("scrub_legacy_job_error_messages (legacy rows hold app text only)", () => {
  const created: TestUser[] = [];

  beforeEach(() => {
    created.length = 0;
  });

  afterEach(async () => {
    for (const u of created) {
      await deleteTestUser(u.id);
    }
  });

  async function makeUser(prefix?: string): Promise<TestUser> {
    const u = await createTestUser(prefix);
    created.push(u);
    return u;
  }

  // The raw text the research observed on production rows, plus a Sunburst line.
  const RAW_TEXTS = [
    "Signal timed out.",
    'Replicate predictions.create failed (502): <!DOCTYPE html> <!--[if lt IE 7]> <html class="no-js ie6 oldie" lang="en-US">',
    "Sunburst: The server had an error processing your request. (HTTP 500, code server_error)",
  ];

  interface SeededRow {
    error_code: string | null;
    error_message: string | null;
  }

  /** Insert failed rows owned by `userId`, returning their ids in input order. */
  async function seedFailedRows(userId: string, rows: SeededRow[]): Promise<{ id: string; completedAt: string }[]> {
    const completedAt = new Date(Date.now() - 60_000).toISOString();
    const { data, error } = await withGatewayRetry(() =>
      supabaseAdmin
        .from("jobs")
        .insert(
          rows.map((r) => ({
            user_id: userId,
            status: "failed",
            source_path: `${userId}/seed/source.jpg`,
            error_code: r.error_code,
            error_message: r.error_message,
            completed_at: completedAt,
          })),
        )
        .select("id"),
    );
    expect(error).toBeNull();
    // PostgREST returns a multi-row insert in input order.
    return (data as { id: string }[]).map((r) => ({ id: r.id, completedAt }));
  }

  it("(3a) rewrites each legacy row to its code's record sentence, or null for an unknown code, and is idempotent", async () => {
    const owner = await makeUser("scrub-owner");
    const codes = Object.keys(JOB_FAILURE_RECORD) as JobErrorCode[];

    const rows: SeededRow[] = [
      // One per known code, each holding raw upstream/internal text.
      ...codes.map((code, i) => ({ error_code: code, error_message: RAW_TEXTS[i % RAW_TEXTS.length] })),
      // A code outside the union, and no code at all.
      { error_code: "foo", error_message: "Replicate predictions.create failed (500): internal" },
      { error_code: null, error_message: "Signal timed out." },
      // Already app text: must stay as it is.
      { error_code: "canceled", error_message: JOB_FAILURE_RECORD.canceled },
      // No message at all: the cleanup never fills one in.
      { error_code: "start_failed", error_message: null },
    ];
    const seeded = await seedFailedRows(owner.id, rows);
    const expected = rows.map((r) =>
      r.error_message === null
        ? null
        : r.error_code !== null && Object.hasOwn(JOB_FAILURE_RECORD, r.error_code)
          ? JOB_FAILURE_RECORD[r.error_code as JobErrorCode]
          : null,
    );

    const { data: updatedAtBefore } = await supabaseAdmin
      .from("jobs")
      .select("id, updated_at")
      .in(
        "id",
        seeded.map((s) => s.id),
      );
    const untouchedId = seeded[codes.length + 2].id;
    const untouchedUpdatedAt = updatedAtBefore?.find((r) => r.id === untouchedId)?.updated_at as string;

    const first = await supabaseAdmin.rpc("scrub_legacy_job_error_messages");
    expect(first.error).toBeNull();
    // Every seeded raw row is rewritten: the known codes, "foo" and the null code.
    // Rows other test files leave behind are not under this test's control, so
    // the count is a lower bound; the second call below is the exact check.
    expect(first.data as number).toBeGreaterThanOrEqual(codes.length + 2);

    // Read back through the owner's own Data API session — the channel the leak is about.
    const { data: readBack, error: readError } = await owner.client
      .from("jobs")
      .select("id, status, error_code, error_message, completed_at, updated_at")
      .in(
        "id",
        seeded.map((s) => s.id),
      );
    expect(readError).toBeNull();
    const byId = new Map((readBack ?? []).map((r) => [r.id as string, r]));
    seeded.forEach((s, i) => {
      const row = byId.get(s.id);
      expect(row, `row ${i} (${String(rows[i].error_code)})`).toBeDefined();
      expect(row?.error_message, `row ${i} (${String(rows[i].error_code)})`).toBe(expected[i]);
      expect(row?.status).toBe("failed");
      expect(row?.error_code).toBe(rows[i].error_code);
      expect(new Date(row?.completed_at as string).toISOString()).toBe(s.completedAt);
    });
    // A row already holding its sentence is not written at all.
    expect(byId.get(untouchedId)?.updated_at).toBe(untouchedUpdatedAt);

    const second = await supabaseAdmin.rpc("scrub_legacy_job_error_messages");
    expect(second.error).toBeNull();
    expect(second.data).toBe(0);
  });

  it("(3b) anon and an authenticated user cannot execute it, and a legacy row stays as it was", async () => {
    const owner = await makeUser("scrub-deny");
    const [legacy] = await seedFailedRows(owner.id, [
      { error_code: "start_failed", error_message: "Signal timed out." },
    ]);
    const anon = createSupabaseClient(supabaseUrl, supabaseAnonKey);

    for (const client of [anon, owner.client]) {
      const { error } = await client.rpc("scrub_legacy_job_error_messages");
      expect(error).not.toBeNull();
      // Not "could not find the function": the function exists and the grant refuses it.
      expect(error?.message).toMatch(/permission denied for function/);
    }

    const { data: row } = await supabaseAdmin.from("jobs").select("error_message").eq("id", legacy.id).single();
    expect(row?.error_message).toBe("Signal timed out.");
  });

  it("(3c) leaves a row alone when a concurrent writer changed its code and message while the cleanup waited", async () => {
    const owner = await makeUser("scrub-race");
    const [legacy] = await seedFailedRows(owner.id, [
      { error_code: "start_failed", error_message: "Signal timed out." },
    ]);
    // Session A holds GATE; session B updates the row to `canceled`, then waits
    // on GATE with the row lock held and the update uncommitted. The cleanup
    // starts while B is open, so its snapshot still picks the legacy row, and
    // its UPDATE waits on B. Cancelling A lets B commit; only then does the
    // cleanup's UPDATE re-check the row against its newest version.
    const GATE = 20261212120003n;
    const gateTag = `/* scrub-race-gate:${legacy.id} */`;
    const writerTag = `/* scrub-race-writer:${legacy.id} */`;
    const tagged = (tag: string) => `pid <> pg_backend_pid() and strpos(query, '${tag}') > 0`;
    const settle = (p: Promise<unknown>) =>
      p.then(
        () => "settled",
        (error: unknown) => (error instanceof Error ? error.message : String(error)),
      );

    // The sleep bounds the gate's lifetime if the controller fails.
    const gate = settle(
      privilegedQuery(
        `with g as materialized (select pg_advisory_xact_lock(${GATE})) select pg_sleep(20) from g ${gateTag}`,
      ),
    );
    let writer: Promise<string> | undefined;
    // The native promise of the ONE cleanup call: awaiting the PostgREST builder
    // again would send a second request (full impl review F3).
    let scrub: Promise<{ error: unknown }> | undefined;

    try {
      await vi.waitFor(
        async () => {
          const rows = await privilegedQuery(
            `select 1 from pg_locks join pg_stat_activity using (pid)
              where locktype = 'advisory' and granted and ${tagged(gateTag)}`,
          );
          if (rows.length === 0) throw new Error("The gate has not acquired its lock.");
        },
        { timeout: 7_000 },
      );

      writer = settle(
        privilegedQuery(
          `with w as materialized (
             update public.jobs set error_code = 'canceled', error_message = '${JOB_FAILURE_RECORD.canceled}'
              where id = '${legacy.id}' returning 1
           ), g as materialized (select pg_advisory_xact_lock(${GATE}) from w)
           select count(*) from g ${writerTag}`,
        ),
      );
      const writerPid = await vi.waitFor(
        async () => {
          const rows = await privilegedQuery<{ pid: number }>(
            `select pid from pg_stat_activity where wait_event_type = 'Lock' and ${tagged(writerTag)}`,
          );
          const row = rows.at(0);
          if (!row) throw new Error("The writer is not yet waiting on the gate.");
          return row.pid;
        },
        { timeout: 7_000 },
      );

      const scrubResult = Promise.resolve(supabaseAdmin.rpc("scrub_legacy_job_error_messages"));
      scrub = scrubResult;
      await vi.waitFor(
        async () => {
          const rows = await privilegedQuery(
            `select 1 from pg_stat_activity where ${writerPid} = any(pg_blocking_pids(pid))`,
          );
          if (rows.length === 0) throw new Error("The cleanup is not yet waiting on the writer.");
        },
        { timeout: 7_000 },
      );
      await privilegedQuery(`select pg_cancel_backend(pid) from pg_stat_activity where ${tagged(gateTag)}`);

      expect(await gate).toContain("canceling statement due to user request");
      expect(await writer).toBe("settled");
      expect((await scrubResult).error).toBeNull();

      const { data: row } = await supabaseAdmin
        .from("jobs")
        .select("error_code, error_message")
        .eq("id", legacy.id)
        .single();
      expect(row).toEqual({ error_code: "canceled", error_message: JOB_FAILURE_RECORD.canceled });
    } finally {
      try {
        await privilegedQuery(`select pg_cancel_backend(pid) from pg_stat_activity where ${tagged(gateTag)}`);
      } finally {
        await Promise.allSettled([gate, writer, scrub]);
      }
    }
  });
});
