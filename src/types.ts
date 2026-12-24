/**
 * Shared entity and DTO types for the LuminaClean app.
 *
 * Per CLAUDE.md hard rule, entities and DTOs live here (single canonical
 * `src/types.ts`). Service and API code imports from `@/types`.
 */

// ---------------------------------------------------------------------------
// PhotoJob (table: public.jobs)
// ---------------------------------------------------------------------------

/** Lifecycle state of a photo job. Mirrors `public.photo_job_status`. */
export type PhotoJobStatus = "queued" | "processing" | "succeeded" | "failed";

/** Row-shaped entity for `public.jobs`. Timestamp columns serialize as ISO strings. */
export interface PhotoJob {
  id: string;
  user_id: string;
  status: PhotoJobStatus;
  source_path: string;
  result_path: string | null;
  replicate_prediction_id: string | null;
  /** Pinned Bread model version the job ran (S-11). Written once at prediction-create; null for legacy/pre-S-11 rows. */
  model_version: string | null;
  /** Per-job Bread gamma chosen in the panel (S-12). Null → Edge Function uses the locked default. */
  gamma: number | null;
  /** Per-job Bread strength chosen in the panel (S-12). Null → Edge Function uses the locked default. */
  strength: number | null;
  error_code: string | null;
  error_message: string | null;
  /** The Cloud AI path that admitted the job (`cloud_paths.id`); legacy rows default to `bread`. */
  path_id: string;
  /**
   * Per-job USD estimate snapshotted at admission. PostgREST serialises `numeric`
   * as a JSON number; never do money arithmetic on it in JS.
   */
  est_cost_usd: number;
  /**
   * The provider-neutral "reached the provider" marker, set by the queued →
   * processing claim. A failed job with it set still counts toward Cloud AI caps.
   */
  provider_called_at: string | null;
  created_at: string;
  updated_at: string;
  completed_at: string | null;
}

// ---------------------------------------------------------------------------
// DTOs for photo-job.service.ts
// ---------------------------------------------------------------------------

/** Input to {@link createPhotoJob}. `userId` is authoritative caller context (never client-supplied). */
export interface CreatePhotoJobCommand {
  userId: string;
  fileExtension: "jpg" | "png" | "heic";
  mimeType: "image/jpeg" | "image/png" | "image/heic";
  /**
   * The env override (`CLOUD_DAILY_CAP`) handed to the guarded admission write as
   * `p_env_cap`. The caps themselves live in the database (`cloud_settings`,
   * `cloud_paths`); a positive value here is a ceiling on the global daily job
   * cap, and a caller with no override passes the int4 maximum. **Required,
   * never optional**: an omitted value must not become "no ceiling" by accident.
   * `0`, null or negative makes the database answer `paused`.
   */
  envCap: number;
  /**
   * The Cloud AI path the user was shown (`cloud_paths.id`), sent as `p_path_id`.
   * The database admits only when it is still the enabled active path, so an
   * admin switch between page load and submit answers `no_path`, never a job on
   * a path the user did not consent to. The one exception is a maintainer naming
   * the admin test path with `allowTestPath` (`p_allow_test_path`).
   */
  pathId: string;
  /**
   * Skip the DB `paused` flag for this admission (`p_bypass_pause`). True only
   * for a user in `ADMIN_USER_IDS`, decided server-side; every cap and budget
   * still applies.
   */
  bypassPause: boolean;
  /**
   * Let the database admit this job on the admin test path
   * (`cloud_settings.admin_test_path_id`, `p_allow_test_path`) when `pathId`
   * names it, whatever that path's `enabled` / `is_active`. True only for a
   * user in `ADMIN_USER_IDS`, decided server-side from the session; every
   * pause, cap and budget still applies. Migration `20261223120000`.
   */
  allowTestPath: boolean;
  /** Optional Bread params (S-12). Omitted → row stores null and the Edge Function uses locked defaults. */
  gamma?: number;
  strength?: number;
}

/**
 * Request body for `POST /api/enhance/cloud/create-job`. `userId` is NOT part
 * of the body — the route derives it from the session. HEIC is excluded
 * (S-03 only sends JPG/PNG). Mirrored by `createPhotoJobRequestSchema`.
 */
export interface CreatePhotoJobRequest {
  fileExtension: "jpg" | "png";
  mimeType: "image/jpeg" | "image/png";
  /**
   * The active Cloud AI path the page rendered (`cloud_paths.id`). Required: a
   * cached page that omits it gets 400 and is asked to reload, rather than
   * reaching a path whose consent it never showed.
   */
  pathId: string;
  /** Optional Bread params (S-12), bound-validated by `createPhotoJobRequestSchema` (gamma ≤ 1.5, strength ≤ 0.2). */
  gamma?: number;
  strength?: number;
}

/**
 * Why `public.admit_cloud_job` declined a job. The function returns one of these
 * or `admitted`; it inserts the row only on `admitted`.
 *
 * - `paused` — DB pause, env override 0, or the settings row is missing.
 * - `no_path` — no enabled active Cloud AI path (or the requested path is not it,
 *   and is not the admin test path a maintainer may name with `p_allow_test_path`).
 * - `daily_cap` / `monthly_cap` — a global or per-path job count is used up.
 * - `daily_budget` / `monthly_budget` — the job's USD estimate would exceed a budget.
 */
export type AdmissionRejection = "paused" | "no_path" | "daily_cap" | "monthly_cap" | "daily_budget" | "monthly_budget";

/** Output of {@link createPhotoJob}. S-03 uploads with raw PUT to the absolute `uploadUrl`. */
export interface CreatePhotoJobResponse {
  jobId: string;
  uploadUrl: string;
  uploadToken: string;
  sourcePath: string;
}

/** What {@link createPhotoJob} returns: the admitted job, or the database's reason for declining it. */
export type CreatePhotoJobResult = CreatePhotoJobResponse | { rejected: AdmissionRejection };

/** Input to {@link markJobSucceeded}. Called by S-04's Edge Function when Replicate returns a result. */
export interface MarkJobSucceededCommand {
  jobId: string;
  resultPath: string;
  /** Written only when present; omitting it leaves any stored prediction id intact. */
  replicatePredictionId?: string;
  /**
   * Written only when present (a sync provider such as Sunburst, which has no
   * `recordJobPrediction` step); omitting it leaves any stored version intact.
   */
  modelVersion?: string;
}

/**
 * Input to {@link recordJobPrediction}. Called by S-04's Edge Function `/start`
 * route after it claims the job and creates the Replicate prediction. `replicatePredictionId` is
 * stored so `/callback` can cross-check the completion payload. `modelVersion`
 * is the pinned Bread version the prediction ran (S-11 telemetry) — required so
 * every processing row records it; `markJobSucceeded` never overwrites it.
 */
export interface RecordJobPredictionCommand {
  jobId: string;
  replicatePredictionId: string;
  modelVersion: string;
}

/**
 * The closed set of `jobs.error_code` values a writer produces (change
 * `cloud-error-message-leak`). The page picks its failure copy by this code and
 * every code→text map is typed `Record<JobErrorCode, string>`, so a code without
 * copy is a type error. `PhotoJob.error_code` stays `string | null`: a legacy row
 * may hold a value outside this union, which the page treats as unknown.
 */
export type JobErrorCode =
  | "start_failed"
  | "provider_rate_limited"
  | "moderation_blocked"
  | "provider_timeout"
  | "provider_billing_limit"
  | "replicate_failed"
  | "input_has_alpha"
  | "callback_failed"
  | "timeout"
  | "canceled"
  | "abandoned";

/**
 * Input to {@link markJobFailed}. Called by S-04's Edge Function on a pipeline
 * error or a failed Replicate prediction. On a confirmed flip the source object
 * is deleted (S-08: the failed-path half of the ≤24h source-retention NFR).
 *
 * It carries a code and no text (change `cloud-error-message-leak`): the service
 * writes the code's fixed record sentence (`JOB_FAILURE_RECORD`), so no caller can
 * put upstream or internal text on a row its owner can read. Diagnostic detail
 * goes to Sentry and the Edge log.
 */
export interface MarkJobFailedCommand {
  jobId: string;
  errorCode: JobErrorCode;
  /**
   * Flip only from this state (change `cloud-ai-provider-seam`, review F12).
   * `/start` passes `queued` before its claim and `processing` after it, so a
   * duplicate start that fails while its peer owns the claim cannot fail the
   * peer's job or delete its source. Omitted → either pending state.
   */
  fromStatus?: "queued" | "processing";
}

/**
 * Input to {@link markPendingJobFailedForOwner}. Used by the client watchdog's
 * `POST /api/enhance/cloud/timeout` route. The update is owner-scoped
 * (`userId`) and guarded to only flip rows still in a non-terminal state, so a
 * Replicate success that landed first is never overwritten (no read-then-write
 * race).
 */
export interface MarkPendingJobFailedCommand {
  jobId: string;
  userId: string;
  /** A code only, as in {@link MarkJobFailedCommand}: the row's text is the code's record sentence. */
  errorCode: JobErrorCode;
}

// ---------------------------------------------------------------------------
// DTOs for the owner admin panel (cloud-admin.handler.ts, change `cloud-ai-paths-admin`)
// ---------------------------------------------------------------------------
//
// Every USD amount is a decimal STRING (scale 4, as Postgres prints `numeric`),
// never a JS number: budgets, estimates and usage totals must not pass through
// floating point on their way to or from the panel.

/** The `cloud_settings` singleton, as the panel shows and edits it. */
export interface CloudSettingsAdmin {
  revision: number;
  paused: boolean;
  global_daily_cap: number;
  global_monthly_cap: number;
  global_daily_budget_usd: string | null;
  global_monthly_budget_usd: string | null;
  /**
   * The admin test path (change `cloud-admin-test-path`): the one path a maintainer in
   * `ADMIN_USER_IDS` may submit to while the public keeps the active path, whatever its
   * `enabled` / `is_active`. Its jobs count toward every cap. Null: none.
   */
  admin_test_path_id: string | null;
  updated_at: string;
  updated_by: string | null;
}

/** One `cloud_paths` row, as the panel shows and edits it. A null cap or budget leaves that level unrestricted. */
export interface CloudPathAdmin {
  revision: number;
  id: string;
  label: string;
  /** The backend that runs the path (`cloud_paths.provider`). Read-only in the panel. */
  provider: string;
  enabled: boolean;
  is_active: boolean;
  daily_cap: number | null;
  monthly_cap: number | null;
  daily_budget_usd: string | null;
  monthly_budget_usd: string | null;
  est_cost_usd: string;
  updated_at: string;
  updated_by: string | null;
}

/**
 * The active Cloud AI path as the enhance page renders it (change
 * `gpt-image-26-sunburst-delivery`): the one `cloud_paths` row that is
 * `is_active and enabled`. The page passes `null` when none is, or the read failed.
 */
export interface ActiveCloudPath {
  /** `cloud_paths.id`, sent back as create-job's `pathId`. */
  id: string;
  /** `cloud_paths.provider`, e.g. `replicate` or `openai`. */
  provider: string;
}

/** Counted jobs and estimated USD in one window (`read_cloud_usage`). */
export interface CloudUsageWindow {
  jobs: number;
  usd: string;
}

/** `read_cloud_usage()`: today's and this month's counted jobs, globally and per path, at one as-of timestamp. */
export interface CloudUsage {
  as_of: string;
  day_start: string;
  month_start: string;
  global: { day: CloudUsageWindow; month: CloudUsageWindow };
  paths: Record<string, { day: CloudUsageWindow; month: CloudUsageWindow }>;
}

/**
 * How the `CLOUD_DAILY_CAP` env override bears on the global daily job cap:
 * `unset` → the DB cap alone; `paused` → env 0 pauses Cloud whatever the DB
 * says; `ceiling` → effective cap is min(DB cap, env).
 */
export interface CloudEnvOverride {
  mode: "unset" | "paused" | "ceiling";
  /** The configured env value, null when unset. */
  configured: number | null;
  /** The global daily job cap admission actually applies (0 when env-paused). */
  effective_daily_cap: number;
  /** Which control sets `effective_daily_cap`. */
  source: "database" | "env";
}

/** Everything the panel renders. */
export interface CloudAdminState {
  settings: CloudSettingsAdmin;
  paths: CloudPathAdmin[];
  usage: CloudUsage;
  env: CloudEnvOverride;
}

/** Body of `PUT /api/admin/cloud-settings` — the complete global form. */
export interface UpdateCloudSettingsRequest {
  expected_revision: number;
  paused: boolean;
  global_daily_cap: number;
  global_monthly_cap: number;
  global_daily_budget_usd: string | null;
  global_monthly_budget_usd: string | null;
  admin_test_path_id: string | null;
}

/** Body of `PUT /api/admin/cloud-paths` — the complete form of one path. */
export interface UpdateCloudPathRequest {
  expected_revision: number;
  id: string;
  enabled: boolean;
  /** true makes this path the active one; false leaves the active designation as it is. */
  activate: boolean;
  daily_cap: number | null;
  monthly_cap: number | null;
  daily_budget_usd: string | null;
  monthly_budget_usd: string | null;
  est_cost_usd: string;
}
