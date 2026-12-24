import type { SupabaseClient } from "@supabase/supabase-js";
import type {
  AdmissionRejection,
  CreatePhotoJobCommand,
  CreatePhotoJobResult,
  MarkJobFailedCommand,
  MarkJobSucceededCommand,
  MarkPendingJobFailedCommand,
  PhotoJob,
  RecordJobPredictionCommand,
} from "@/types";
import { JOB_FAILURE_RECORD } from "@/lib/services/job-failure";

const PHOTOS_BUCKET = "photos";
const JOBS_TABLE = "jobs";

// Stale-pending sweep bounds (S-08 Phase 3). A non-terminal row older than this
// is treated as a browser-closed stall no inline hook can reach: the client
// watchdog never fired (tab gone) and no `/callback` will arrive. 1h sits far
// above the 5-min processing watchdog + the worst observed cold-boot tail
// (>300s under platform load, per the SOURCE_URL_TTL note in enhance/index.ts)
// + Replicate's ~30-min run window, yet far below the 24h retention window — so
// the sweep never flips a legitimately in-flight job.
const STALE_PENDING_JOB_MS = 3_600_000;
// Per-call ceiling on how many stale rows one create-job sweep reclaims. Keeps
// the best-effort pass cheap; a larger backlog drains over subsequent submits
// (surfaced via console.warn — no silent cap).
const SWEEP_MAX = 100;
// Scheduled-reaper source-retention window. A `source.*` object older than this
// is an orphan by definition (every terminal path deletes the source on its
// flip), so the global reaper removes it regardless of job status. 23h pairs
// with the hourly cron so worst-case object age (run interval + threshold) stays
// within the ≤24h retention NFR (Risk #5).
const ABANDONED_SOURCE_RETENTION_MS = 82_800_000; // 23h
// Scheduled-reaper result-retention window (change `sunburst-beta-privacy`,
// owner decision 2026-12-06: result images are deleted 7 days after they are
// made). 167h pairs with the hourly cron so worst-case object age stays within
// the 7 days the privacy notice promises — the same rule as the 23h source window.
const RESULT_RETENTION_MS = 601_200_000; // 167h

// Observability seam (Phase 3 of sentry-integration). This module is imported by
// BOTH runtimes — the workerd app (@sentry/cloudflare) and the Deno Edge Function
// (@sentry/deno) — so it MUST stay SDK-free. Each runtime wires its own Sentry at
// init via setObservabilityWarnCapture; the default is log-only (no-op). The
// best-effort swallow sites below call it ALONGSIDE their existing console.warn so
// silent degradation surfaces as a Sentry *warning* (not an error — no alert noise
// or quota burn). Capture-hook failures must never affect job logic, so the swallow
// behavior is unchanged. The shared scrub (sentry-scrub.ts) redacts the message.
type WarnCapture = (message: string) => void;
let captureWarning: WarnCapture = () => undefined;
export function setObservabilityWarnCapture(fn: WarnCapture): void {
  captureWarning = fn;
}

/**
 * Best-effort delete of a private `photos` object, shared by every terminal
 * transition. Swallows storage errors with a `console.warn` — an orphaned
 * object is an operator-cleanup concern, never a user-facing failure — and
 * never throws. `admin` must be a service-role client (bypasses RLS); paths are
 * server-derived (`${userId}/${jobId}/...`), so no owner scoping is needed.
 * Deleting an absent object is a harmless no-op.
 */
async function bestEffortRemove(admin: SupabaseClient, path: string, label: string): Promise<void> {
  const { error } = await admin.storage.from(PHOTOS_BUCKET).remove([path]);
  if (error) {
    const msg = `${label}: object delete for ${path} failed: ${error.message}`;
    // eslint-disable-next-line no-console
    console.warn(msg);
    captureWarning(msg);
  }
}

/** Delete a job's source object (best-effort). See {@link bestEffortRemove}. */
export async function deleteJobSource(admin: SupabaseClient, sourcePath: string): Promise<void> {
  await bestEffortRemove(admin, sourcePath, "deleteJobSource");
}

/** Delete a job's result object (best-effort). See {@link bestEffortRemove}. */
export async function deleteJobResult(admin: SupabaseClient, resultPath: string): Promise<void> {
  await bestEffortRemove(admin, resultPath, "deleteJobResult");
}

/** Every reason `admit_cloud_job` can return other than `admitted`. */
const ADMISSION_REJECTIONS: ReadonlySet<string> = new Set<AdmissionRejection>([
  "paused",
  "no_path",
  "daily_cap",
  "monthly_cap",
  "daily_budget",
  "monthly_budget",
]);

/**
 * Mint a one-shot signed upload URL for a new photo source object and admit the
 * matching `queued` row into `public.jobs` through the **guarded write**. The
 * client then PUTs the file directly to the absolute signed URL.
 *
 * **`public.admit_cloud_job` is the only admission gate** (migration
 * `20261127120000`, change `cloud-ai-paths-admin`). It holds a transaction-scoped
 * advisory lock across the counts AND the insert and checks every policy level —
 * the DB pause, the active path (or, for a maintainer, the admin test path via
 * `p_allow_test_path`), global and per-path job caps per UTC day and
 * month, and the USD budgets — against values held in `cloud_settings` and
 * `cloud_paths`. There is no JavaScript copy of that logic, so nothing here can
 * drift from it. `cmd.envCap` is only the env override (`p_env_cap`): a ceiling
 * on the global daily cap, or the int4 maximum when no override is configured.
 * `cmd.pathId` is the path the user was shown (`p_path_id`), and
 * `cmd.bypassPause` (`p_bypass_pause`) lets a maintainer through the DB pause
 * flag only — migration `20261205120000`. `cmd.allowTestPath`
 * (`p_allow_test_path`) lets a maintainer be admitted on the admin test path
 * when `pathId` names it — migration `20261223120000`.
 *
 * Returns the job on `admitted`, or `{ rejected: <reason> }` when the database
 * declines. The route maps the reason to 429/503. An unavailable active path
 * warns locally and in Sentry so the owner can correct the configuration.
 * Cap, budget and pause responses are expected policy outcomes. An RPC *error*, or
 * a result that is not one of the known strings, throws: that is a fault (or a
 * drifted database contract), never a used-up limit, and throwing keeps spend
 * fail-closed — no job is returned, so no upload and no model work follow.
 *
 * Order is mint-then-admit, unchanged: a declined admission leaves an unused
 * signed upload token and no object, which costs nothing.
 *
 * The signed URL is **one-shot**: if the client retries the upload (e.g.,
 * after a network failure), the caller must invoke `createPhotoJob` again
 * to mint a fresh token. S-03 should design its retry UX accordingly.
 *
 * `admin` must be built via `createAdminClient` (server-only, bypasses RLS) —
 * `admit_cloud_job` is granted to `service_role` alone. `cmd.userId` is
 * authoritative caller context (typically `context.locals.user.id`) — never
 * client-supplied.
 */
export async function createPhotoJob(admin: SupabaseClient, cmd: CreatePhotoJobCommand): Promise<CreatePhotoJobResult> {
  const jobId = crypto.randomUUID();
  const sourcePath = `${cmd.userId}/${jobId}/source.${cmd.fileExtension}`;

  const { data: signed, error: signError } = await admin.storage.from(PHOTOS_BUCKET).createSignedUploadUrl(sourcePath);
  if (signError) {
    throw new Error(`createPhotoJob: failed to mint signed upload URL for ${sourcePath}: ${signError.message}`);
  }

  const { data: outcome, error: admitError } = (await admin.rpc("admit_cloud_job", {
    p_job_id: jobId,
    p_user_id: cmd.userId,
    p_source_path: sourcePath,
    // Per-job Bread params (S-12); null → Edge Function uses the locked defaults.
    p_gamma: cmd.gamma ?? null,
    p_strength: cmd.strength ?? null,
    // The path the user was shown. The database admits only while it is still
    // the enabled active path; a switch since page load answers `no_path`.
    p_path_id: cmd.pathId,
    p_env_cap: cmd.envCap,
    // Skips only the DB pause flag (maintainer pilot); caps and budgets still apply.
    p_bypass_pause: cmd.bypassPause,
    // Lets a maintainer name the admin test path (even a disabled one); nothing
    // else is skipped. False for everyone else, so they see the active path only.
    p_allow_test_path: cmd.allowTestPath,
  })) as { data: unknown; error: { message: string } | null };
  if (admitError) {
    throw new Error(`createPhotoJob: guarded admission failed for job ${jobId}: ${admitError.message}`);
  }
  if (outcome === "admitted") {
    return {
      jobId,
      uploadUrl: signed.signedUrl,
      uploadToken: signed.token,
      sourcePath,
    };
  }
  if (typeof outcome === "string" && ADMISSION_REJECTIONS.has(outcome)) {
    if (outcome === "no_path") {
      // `no_path` has two causes the function does not tell apart: no enabled
      // active path at all (a configuration fault), or a requested path that is
      // no longer the active one (a page loaded before an admin switch). Name
      // the requested path and claim neither.
      const msg = `createPhotoJob: requested Cloud AI path "${cmd.pathId}" is not the enabled active path (no_path); either the active path changed since the page loaded or no path is enabled and active`;
      // eslint-disable-next-line no-console
      console.warn(msg);
      captureWarning(msg);
    }
    return { rejected: outcome as AdmissionRejection };
  }
  // Anything else means the database contract drifted (an old boolean function,
  // a new reason this code does not know). Folding it into a rejection would
  // tell the user to come back later for what is really a broken deployment.
  throw new Error(
    `createPhotoJob: admit_cloud_job returned an unknown result (${JSON.stringify(outcome)}) for job ${jobId}`,
  );
}

/**
 * Transition a job to `succeeded` (guarded: only a live `processing` row) and
 * delete its source object — the enforcement point for the ≤24h source-retention
 * NFR. Returns `true` iff the row was actually flipped.
 *
 * A single guarded UPDATE (`.eq("status","processing")`) closes the F9 TOCTOU
 * race: if the client watchdog already flipped the row to `failed`, this no-ops
 * (returns `false`) instead of resurrecting it, and the caller (`/callback`)
 * cleans up the result it uploaded. `processing` ONLY (not `[queued,processing]`)
 * is safe + intentional — a `queued` row can't match `/callback`'s fail-closed
 * prediction-id cross-check, so it never reaches here.
 *
 * Source delete fires only on a confirmed flip (best-effort; a missed delete is
 * an operator-cleanup concern, not a user-facing error).
 *
 * `admin` must be built via `createAdminClient` (server-only, bypasses RLS).
 */
export async function markJobSucceeded(admin: SupabaseClient, cmd: MarkJobSucceededCommand): Promise<boolean> {
  const { data, error } = (await admin
    .from(JOBS_TABLE)
    .update({
      status: "succeeded",
      result_path: cmd.resultPath,
      // Written only when given: a provider without a prediction id (or a caller
      // that omits it) must never null the id `recordJobPrediction` stored.
      ...(cmd.replicatePredictionId !== undefined ? { replicate_prediction_id: cmd.replicatePredictionId } : {}),
      // Same rule for the model version: a sync provider records it here, and
      // an async one's value from `recordJobPrediction` is never nulled.
      ...(cmd.modelVersion !== undefined ? { model_version: cmd.modelVersion } : {}),
      completed_at: new Date().toISOString(),
    })
    .eq("id", cmd.jobId)
    .eq("status", "processing")
    .select("source_path")) as {
    data: { source_path: string }[] | null;
    error: { message: string } | null;
  };
  if (error) {
    throw new Error(`markJobSucceeded: failed to update job ${cmd.jobId}: ${error.message}`);
  }
  const row = data?.[0];
  if (row) {
    await deleteJobSource(admin, row.source_path);
  }
  return Boolean(row);
}

/**
 * Read a single job row by id (including `source_path` / `user_id`), or `null`
 * when no row matches. The Edge Function `/start` route uses this to resolve
 * the source object before minting the Replicate input URL.
 *
 * `admin` must be built via `createAdminClient` (server-only, bypasses RLS).
 */
export async function getJobById(admin: SupabaseClient, jobId: string): Promise<PhotoJob | null> {
  const { data, error } = (await admin.from(JOBS_TABLE).select("*").eq("id", jobId).maybeSingle()) as {
    data: PhotoJob | null;
    error: { message: string } | null;
  };
  if (error) {
    throw new Error(`getJobById: failed to read job ${jobId}: ${error.message}`);
  }
  return data;
}

/**
 * Atomically claim a queued job for one `/start` invocation. The guarded
 * transition is the ownership boundary before any paid provider work starts.
 * Concurrent or replayed invocations receive `null` and must not create a
 * prediction.
 *
 * The same UPDATE sets `provider_called_at`, the provider-neutral "reached the
 * provider" marker of the counted-job predicate (change `cloud-ai-provider-seam`).
 * It must stay in THIS statement: a separate write would reopen the window in
 * which a job that reached the provider and then failed goes uncounted. The
 * caller therefore claims only after every check that may fail without billing.
 *
 * `admin` must be built via `createAdminClient` (server-only, bypasses RLS).
 */
export async function claimJobForProcessing(admin: SupabaseClient, jobId: string): Promise<PhotoJob | null> {
  const { data, error } = (await admin
    .from(JOBS_TABLE)
    .update({ status: "processing", provider_called_at: new Date().toISOString() })
    .eq("id", jobId)
    .eq("status", "queued")
    .select("*")
    .maybeSingle()) as {
    data: PhotoJob | null;
    error: { message: string } | null;
  };
  if (error) {
    throw new Error(`claimJobForProcessing: failed to claim job ${jobId}: ${error.message}`);
  }
  return data;
}

/**
 * Persist the provider identity for a claimed processing job exactly once.
 * Both NULL guards are load-bearing: a replay or competing invocation cannot
 * replace the prediction id or pinned model version after either is set.
 * Returns false when the row was terminalized or already populated.
 *
 * `admin` must be built via `createAdminClient` (server-only, bypasses RLS).
 */
export async function recordJobPrediction(admin: SupabaseClient, cmd: RecordJobPredictionCommand): Promise<boolean> {
  const { data, error } = (await admin
    .from(JOBS_TABLE)
    .update({
      replicate_prediction_id: cmd.replicatePredictionId,
      model_version: cmd.modelVersion,
    })
    .eq("id", cmd.jobId)
    .eq("status", "processing")
    .is("replicate_prediction_id", null)
    .is("model_version", null)
    .select("id")
    .maybeSingle()) as {
    data: { id: string } | null;
    error: { message: string } | null;
  };
  if (error) {
    throw new Error(`recordJobPrediction: failed to update job ${cmd.jobId}: ${error.message}`);
  }
  return Boolean(data);
}

/**
 * Guarded transition to `failed` with an error code, the code's record sentence
 * (`JOB_FAILURE_RECORD`, never caller text) and `completed_at`,
 * and delete the source object when (and only when) the row actually flips.
 * Only a still-pending row (`queued`/`processing`, or just `cmd.fromStatus`
 * when given) transitions; a no-op on any other row skips the delete. Returns `true` iff a row was flipped
 * (callers may ignore it). Closes the failed-path half of the ≤24h
 * source-retention NFR (S-08).
 *
 * `admin` must be built via `createAdminClient` (server-only, bypasses RLS).
 */
export async function markJobFailed(admin: SupabaseClient, cmd: MarkJobFailedCommand): Promise<boolean> {
  const { data, error } = (await admin
    .from(JOBS_TABLE)
    .update({
      status: "failed",
      error_code: cmd.errorCode,
      error_message: JOB_FAILURE_RECORD[cmd.errorCode],
      completed_at: new Date().toISOString(),
    })
    .eq("id", cmd.jobId)
    .in("status", cmd.fromStatus ? [cmd.fromStatus] : ["queued", "processing"])
    .select("id, source_path")) as {
    data: { id: string; source_path: string }[] | null;
    error: { message: string } | null;
  };
  if (error) {
    throw new Error(`markJobFailed: failed to update job ${cmd.jobId}: ${error.message}`);
  }
  const row = data?.[0];
  if (row) {
    await deleteJobSource(admin, row.source_path);
  }
  return Boolean(row);
}

/**
 * Owner-scoped, race-safe transition to `failed` for the client watchdog's
 * timeout route. A SINGLE guarded UPDATE flips the row only when it is still
 * `queued`/`processing` AND owned by `userId`; the `select` makes the affected
 * rows observable so the boolean return distinguishes "flipped to failed" from
 * "already terminal" (a Replicate success that landed first is left untouched —
 * no read-then-write race). On a confirmed flip the source object is deleted
 * (S-08: the browser-open client-timeout half of the ≤24h source-retention NFR).
 *
 * Returns `true` iff a row was actually transitioned.
 *
 * `admin` must be built via `createAdminClient` (server-only, bypasses RLS).
 */
export async function markPendingJobFailedForOwner(
  admin: SupabaseClient,
  cmd: MarkPendingJobFailedCommand,
): Promise<boolean> {
  const { data, error } = (await admin
    .from(JOBS_TABLE)
    .update({
      status: "failed",
      error_code: cmd.errorCode,
      error_message: JOB_FAILURE_RECORD[cmd.errorCode],
      completed_at: new Date().toISOString(),
    })
    .eq("id", cmd.jobId)
    .eq("user_id", cmd.userId)
    .in("status", ["queued", "processing"])
    .select("id, source_path")) as {
    data: { id: string; source_path: string }[] | null;
    error: { message: string } | null;
  };
  if (error) {
    throw new Error(`markPendingJobFailedForOwner: failed to update job ${cmd.jobId}: ${error.message}`);
  }
  const row = data?.[0];
  if (row) {
    await deleteJobSource(admin, row.source_path);
  }
  return Boolean(row);
}

/**
 * Owner-scoped, bounded, best-effort reclaim of the caller's OWN stale
 * non-terminal jobs (and their source objects) — the one ≤24h-retention case no
 * inline terminal hook reaches: a browser-closed stall where the client watchdog
 * never fired and no `/callback` will arrive. Selects up to `max` of the caller's
 * `queued`/`processing` rows older than `staleMs` (oldest first), flips them to
 * `failed` (`error_code: "abandoned"`) in one guarded UPDATE, and deletes all
 * their sources in a SINGLE batched `storage.remove`. Returns the swept count;
 * warns when it hits `max` (no silent cap — more may remain, draining on later
 * submits). **Never throws** — a sweep fault must never block job creation.
 *
 * Cap interaction (intended): a counted job is `status <> 'failed' or
 * provider_called_at is not null or replicate_prediction_id is not null`
 * (change `cloud-ai-provider-seam`). Flipping an abandoned row that was never
 * claimed for a provider call (still `queued`, or a legacy row with neither the
 * marker nor a prediction id) to `failed` releases its cap slot and its cost
 * estimate. A row that `claimJobForProcessing` claimed carries the marker, so it
 * stays counted after the sweep, even if no prediction id was ever recorded.
 *
 * `admin` must be built via `createAdminClient` (server-only, bypasses RLS).
 */
export async function sweepStalePendingJobsForOwner(
  admin: SupabaseClient,
  userId: string,
  opts?: { staleMs?: number; max?: number },
): Promise<number> {
  const staleMs = opts?.staleMs ?? STALE_PENDING_JOB_MS;
  const max = opts?.max ?? SWEEP_MAX;
  try {
    const thresholdIso = new Date(Date.now() - staleMs).toISOString();

    // 1. Find the caller's stale non-terminal rows (oldest first, bounded).
    const { data: stale, error: selectError } = (await admin
      .from(JOBS_TABLE)
      .select("id, source_path")
      .eq("user_id", userId)
      .in("status", ["queued", "processing"])
      .lt("created_at", thresholdIso)
      .order("created_at", { ascending: true })
      .limit(max)) as {
      data: { id: string; source_path: string }[] | null;
      error: { message: string } | null;
    };
    if (selectError) {
      throw new Error(selectError.message);
    }
    const rows = stale ?? [];
    if (rows.length === 0) {
      return 0;
    }

    // 2. Guarded flip → failed for exactly those ids — still owner-scoped AND
    //    still non-terminal, so a row that terminalized between the select and
    //    here (a late /callback, the watchdog) is left untouched. The `select`
    //    drives the source deletes off the rows that actually flipped.
    const ids = rows.map((r) => r.id);
    const { data: flipped, error: updateError } = (await admin
      .from(JOBS_TABLE)
      .update({
        status: "failed",
        error_code: "abandoned",
        error_message: JOB_FAILURE_RECORD.abandoned,
        completed_at: new Date().toISOString(),
      })
      .eq("user_id", userId)
      .in("id", ids)
      .in("status", ["queued", "processing"])
      .select("source_path")) as {
      data: { source_path: string }[] | null;
      error: { message: string } | null;
    };
    if (updateError) {
      throw new Error(updateError.message);
    }
    const flippedRows = flipped ?? [];

    // 3. SINGLE batched delete for all flipped sources (supabase-js `.remove()`
    //    takes a path array). Absent objects are harmless no-ops. Best-effort:
    //    a storage error is warned, never thrown.
    const sourcePaths = flippedRows.map((r) => r.source_path).filter(Boolean);
    if (sourcePaths.length > 0) {
      const { error: removeError } = await admin.storage.from(PHOTOS_BUCKET).remove(sourcePaths);
      if (removeError) {
        // eslint-disable-next-line no-console
        console.warn(`sweepStalePendingJobsForOwner: source batch delete failed: ${removeError.message}`);
      }
    }

    const sweptCount = flippedRows.length;
    if (sweptCount >= max) {
      // eslint-disable-next-line no-console
      console.warn(
        `sweepStalePendingJobsForOwner: hit the ${max}-row cap for user ${userId} — ` +
          `more stale rows may remain and will drain on subsequent submits.`,
      );
    }
    return sweptCount;
  } catch (err) {
    // Best-effort: never block job creation. Log + capture, report zero swept.
    const msg = `sweepStalePendingJobsForOwner: sweep failed for user ${userId}: ${err instanceof Error ? err.message : String(err)}`;
    // eslint-disable-next-line no-console
    console.warn(msg);
    captureWarning(msg);
    return 0;
  }
}

/**
 * Cross-user, scheduled retention reaper — the owner-agnostic backstop for the
 * ≤24h source-retention NFR (Risk #5), plus the 7-day result window. Runs three
 * independent best-effort passes:
 *
 *  1. **Row-flip (SQL only).** Flip every non-terminal (`queued`/`processing`)
 *     job older than `staleMs` → `failed` (`error_code: "abandoned"`) in one
 *     guarded UPDATE. Touches only `jobs`; it does NOT delete sources (pass 2
 *     owns all deletes). This is {@link sweepStalePendingJobsForOwner}'s flip
 *     minus the `user_id` filter — it keeps the DB consistent and the daily-cap
 *     tally accurate for users who never return.
 *  2. **Storage-first delete.** Delete EVERY `source.*` object older than
 *     `retentionMs` via the Storage API, regardless of job status — the literal
 *     NFR invariant. Status-agnostic, so it catches the gaps the inline terminal
 *     hooks structurally cannot reach: legacy already-terminal orphans,
 *     abandon-and-never-return, and best-effort-delete failures. Stale paths
 *     come from the `stale_source_object_paths` RPC (a SECURITY DEFINER read of
 *     `storage.objects` — PostgREST doesn't expose the `storage` schema and SQL
 *     cannot delete the object).
 *  3. **Result retention.** Delete EVERY `result.*` object older than
 *     `resultRetentionMs` (default 167h, so ≤ 7 days with the hourly tick) via
 *     the Storage API, status-agnostic, from the `stale_result_object_paths`
 *     RPC. Never touches `source.*` objects (pass 2 owns those).
 *
 * Each pass is isolated in its own try/catch and the function NEVER throws — a
 * reaper fault must not surface anywhere user-facing. Bounded by `max` with no
 * silent cap (warns when the stale source set hits the bound; the remainder
 * drains on the next run). Returns the `{ flipped, deleted, resultsDeleted }`
 * counts.
 *
 * `admin` must be a service-role client (bypasses RLS; the RPC is granted to
 * `service_role` only). Thresholds are overridable via `opts` (used by tests to
 * drive staleness deterministically instead of backdating storage timestamps).
 */
export async function sweepAbandonedSourcesGlobally(
  admin: SupabaseClient,
  opts?: { staleMs?: number; retentionMs?: number; resultRetentionMs?: number; max?: number },
): Promise<{ flipped: number; deleted: number; resultsDeleted: number }> {
  const staleMs = opts?.staleMs ?? STALE_PENDING_JOB_MS;
  const retentionMs = opts?.retentionMs ?? ABANDONED_SOURCE_RETENTION_MS;
  const resultRetentionMs = opts?.resultRetentionMs ?? RESULT_RETENTION_MS;
  const max = opts?.max ?? SWEEP_MAX;

  let flipped = 0;
  let deleted = 0;
  let resultsDeleted = 0;

  // Pass 1 — flip stale non-terminal rows (SQL only; pass 2 owns deletes).
  try {
    const staleIso = new Date(Date.now() - staleMs).toISOString();
    const { data, error } = (await admin
      .from(JOBS_TABLE)
      .update({
        status: "failed",
        error_code: "abandoned",
        error_message: JOB_FAILURE_RECORD.abandoned,
        completed_at: new Date().toISOString(),
      })
      .in("status", ["queued", "processing"])
      .lt("created_at", staleIso)
      .select("id")) as { data: { id: string }[] | null; error: { message: string } | null };
    if (error) {
      throw new Error(error.message);
    }
    flipped = (data ?? []).length;
  } catch (err) {
    const msg = `sweepAbandonedSourcesGlobally: row-flip pass failed: ${err instanceof Error ? err.message : String(err)}`;
    // eslint-disable-next-line no-console
    console.warn(msg);
    captureWarning(msg);
  }

  // Pass 2 — storage-first delete of stale source objects (status-agnostic).
  try {
    const { data: paths, error: rpcError } = (await admin.rpc("stale_source_object_paths", {
      older_than_seconds: Math.floor(retentionMs / 1000),
      max_rows: max,
    })) as { data: { name: string }[] | null; error: { message: string } | null };
    if (rpcError) {
      throw new Error(rpcError.message);
    }
    const names = (paths ?? []).map((r) => r.name).filter(Boolean);
    if (names.length > 0) {
      const { error: removeError } = await admin.storage.from(PHOTOS_BUCKET).remove(names);
      if (removeError) {
        // eslint-disable-next-line no-console
        console.warn(`sweepAbandonedSourcesGlobally: source batch delete failed: ${removeError.message}`);
      } else {
        deleted = names.length;
      }
    }
    if (names.length >= max) {
      // eslint-disable-next-line no-console
      console.warn(
        `sweepAbandonedSourcesGlobally: hit the ${max}-object cap — more stale sources may remain and will drain next run.`,
      );
    }
  } catch (err) {
    const msg = `sweepAbandonedSourcesGlobally: storage-delete pass failed: ${err instanceof Error ? err.message : String(err)}`;
    // eslint-disable-next-line no-console
    console.warn(msg);
    captureWarning(msg);
  }

  // Pass 3 — delete result images past the 7-day window (status-agnostic).
  // A failure here means the privacy notice's 7-day promise is NOT being kept,
  // so it warns AND captures with that consequence.
  try {
    const { data: paths, error: rpcError } = (await admin.rpc("stale_result_object_paths", {
      older_than_seconds: Math.floor(resultRetentionMs / 1000),
      max_rows: max,
    })) as { data: { name: string }[] | null; error: { message: string } | null };
    if (rpcError) {
      throw new Error(rpcError.message);
    }
    const names = (paths ?? []).map((r) => r.name).filter(Boolean);
    if (names.length > 0) {
      const { error: removeError } = await admin.storage.from(PHOTOS_BUCKET).remove(names);
      if (removeError) {
        throw new Error(`batch delete failed: ${removeError.message}`);
      }
      resultsDeleted = names.length;
    }
    if (names.length >= max) {
      // eslint-disable-next-line no-console
      console.warn(
        `sweepAbandonedSourcesGlobally: hit the ${max}-object cap on results — more stale results may remain and will drain next run.`,
      );
    }
  } catch (err) {
    const msg = `sweepAbandonedSourcesGlobally: result-retention pass failed — result images past 7 days were NOT deleted: ${err instanceof Error ? err.message : String(err)}`;
    // eslint-disable-next-line no-console
    console.warn(msg);
    captureWarning(msg);
  }

  return { flipped, deleted, resultsDeleted };
}

/**
 * Mint a short-TTL signed READ URL for a private `photos` object. The Edge
 * Function `/start` route passes this as Bread's `image` input (Replicate needs
 * a fetchable URL); the browser re-mints a result URL on demand.
 *
 * `admin` must be built via `createAdminClient` (server-only, bypasses RLS).
 */
export async function createSignedReadUrl(
  admin: SupabaseClient,
  path: string,
  expiresInSeconds: number,
): Promise<string> {
  const { data, error } = await admin.storage.from(PHOTOS_BUCKET).createSignedUrl(path, expiresInSeconds);
  if (error) {
    throw new Error(`createSignedReadUrl: failed to sign ${path}: ${error.message}`);
  }
  return data.signedUrl;
}
