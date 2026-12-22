import { STRINGS } from "@/lib/enhance-strings";
import { cloudPathMode } from "@/lib/cloud-path-mode";
import type { ActiveCloudPath, JobErrorCode, PhotoJob, PhotoJobStatus } from "@/types";

/** Coarse render phase the workspace gates on (derived from the live job state). */
export type CloudJobPhase = "idle" | "processing" | "succeeded" | "failed";

// User-facing failure copy — values live in the enhance-strings module (i18n
// readiness), re-exported here under the original names so tests and consumers
// keep their imports. The client-side timeout (the hook's local `timedOut` flag)
// and a row whose `error_code` is `timeout` show the same string, so there's no
// flicker between them.
export const TIMEOUT_MESSAGE = STRINGS.cloudErrors.timeout;
export const GENERIC_FAILED_MESSAGE = STRINGS.cloudErrors.genericFailed;
// Provider (Replicate) rate-limit — distinct from the create-job daily cap, which
// has its own copy. Keyed off the row's `error_code` (`provider_rate_limited`),
// set by the Edge Function's `classifyStartFailure` on a 429.
export const PROVIDER_RATE_LIMITED_MESSAGE = STRINGS.cloudErrors.providerRateLimited;
// Alpha-PNG (RGBA) input rejected by Bread, which needs a 3-channel RGB tensor
// (`error_code` `input_has_alpha`). The reactive recovery (Convert to RGB and try
// again) is offered alongside — see {@link isAlphaInputFailure}.
export const RGBA_ALPHA_MESSAGE = STRINGS.cloudErrors.rgbaAlpha;
// Sunburst failure codes (change `gpt-image-26-sunburst-delivery`), written by
// the Edge's `openai` provider.
export const MODERATION_BLOCKED_MESSAGE = STRINGS.cloudErrors.moderationBlocked;
export const PROVIDER_TIMEOUT_MESSAGE = STRINGS.cloudErrors.providerTimeout;
export const PROVIDER_BILLING_LIMIT_MESSAGE = STRINGS.cloudErrors.providerBillingLimit;
export const CLOUD_UNAVAILABLE_MESSAGE = STRINGS.cloudErrors.cloudUnavailable;

/**
 * User-facing copy per row-level `error_code` (change `cloud-error-message-leak`).
 * Exhaustive over {@link JobErrorCode}: a new code without copy is a type error.
 * A code outside the union (a legacy row, a future writer) is not in this map and
 * shows {@link GENERIC_FAILED_MESSAGE}. The `error_message` column is never read.
 */
const ERROR_CODE_MESSAGES: Readonly<Record<JobErrorCode, string>> = {
  start_failed: GENERIC_FAILED_MESSAGE,
  provider_rate_limited: PROVIDER_RATE_LIMITED_MESSAGE,
  moderation_blocked: MODERATION_BLOCKED_MESSAGE,
  provider_timeout: PROVIDER_TIMEOUT_MESSAGE,
  provider_billing_limit: PROVIDER_BILLING_LIMIT_MESSAGE,
  replicate_failed: GENERIC_FAILED_MESSAGE,
  input_has_alpha: RGBA_ALPHA_MESSAGE,
  callback_failed: GENERIC_FAILED_MESSAGE,
  timeout: TIMEOUT_MESSAGE,
  canceled: STRINGS.cloudErrors.canceled,
  abandoned: GENERIC_FAILED_MESSAGE,
};

/** Own-property lookup, so `toString` or `__proto__` never reads as a known code. */
function isKnownErrorCode(errorCode: string): errorCode is JobErrorCode {
  return Object.hasOwn(ERROR_CODE_MESSAGES, errorCode);
}

/**
 * Whether a failed job is Bread's alpha-channel (RGBA) rejection, which the
 * server classifies as `input_has_alpha`. Drives the workspace's Convert-to-RGB
 * button. Keyed off the code only: a legacy `replicate_failed` row that holds the
 * torch text is not offered the button.
 */
export function isAlphaInputFailure(phase: CloudJobPhase, errorCode: string | null): boolean {
  return phase === "failed" && errorCode === "input_has_alpha";
}

/**
 * Pure decision predicates lifted out of `useCloudJob`'s effect closures so the
 * test-plan §2 Risk #6 logic (re-read-before-fail, idempotent/monotonic apply,
 * succeeded-wins render) is deterministically unit-testable under Node — no React,
 * no Realtime, no mocking. The hook keeps all the async wiring (subscription,
 * timers, the queued-deadline re-read) and routes its decisions through these.
 * Tested by `tests/cloud-job-decisions.test.ts`.
 */

/** A status that closes the job (terminal → clear the watchdog). */
export function isTerminalStatus(next: PhotoJobStatus): boolean {
  return next === "succeeded" || next === "failed";
}

/**
 * Arm the long (cold-boot) budget exactly once, on the first `processing` — the
 * `sawProcessing`-once guard keeps a repeated `processing` event from re-arming it.
 */
export function shouldArmProcessingBudget(next: PhotoJobStatus, sawProcessing: boolean): boolean {
  return next === "processing" && !sawProcessing;
}

/**
 * Re-read-before-fail: at the queued deadline, only a row that is STILL `queued`
 * (or genuinely absent) is a real stall. A row that has advanced to
 * `processing`/terminal must NOT be failed — it gets folded in instead. This is the
 * load-bearing #6 decision (a cold boot that reached `processing` survives).
 */
export function shouldFailAfterQueuedReRead(readStatus: PhotoJobStatus | null): boolean {
  return readStatus === null || readStatus === "queued";
}

/**
 * Whether a cancel click should fire the backend hard-cancel (change
 * `cloud-job-cancel`): only for an in-flight (`processing`) job with a known id —
 * that's the one state with a running prediction to stop. Every other phase
 * (idle / succeeded / failed) keeps the pure client reset; there is nothing to
 * cancel server-side. Consumed by the workspace's mid-processing button.
 */
export function shouldCancelInFlight(phase: CloudJobPhase, jobId: string | null): boolean {
  return phase === "processing" && jobId !== null;
}

/**
 * The `jobs` columns the hook reads, for the catch-up read's `select`. The pushed
 * UPDATE carries the whole row; both delivery paths go through
 * {@link toJobSnapshot}, so dropping `error_code` here would silently swap
 * code-specific copy for the generic message on a failure that lands before the
 * subscription (change `cloud-error-message-leak`, review F1).
 */
export const JOB_SNAPSHOT_COLUMNS = "status, result_path, error_code";

/**
 * The subset of the `jobs` row the hook reads. `error_message` is deliberately
 * absent: the failure copy is chosen by `error_code` alone.
 */
export type JobSnapshotRow = Pick<PhotoJob, "status" | "result_path" | "error_code">;

/** A row snapshot in the hook's own terms, as folded into its state. */
export interface JobSnapshot {
  status: PhotoJobStatus;
  resultPath: string | null;
  errorCode: string | null;
}

/** Maps a row (catch-up read or pushed UPDATE) to the snapshot the hook folds in. */
export function toJobSnapshot(row: JobSnapshotRow): JobSnapshot {
  return { status: row.status, resultPath: row.result_path, errorCode: row.error_code };
}

/** Inputs to {@link deriveCloudPhase} — the live job state the render phase derives from. */
export interface CloudPhaseInput {
  jobId: string | null;
  status: PhotoJobStatus | null;
  hasResult: boolean;
  timedOut: boolean;
  loadError: string | null;
}

/**
 * Coarse render phase. `succeeded` always wins (even against a concurrent timeout):
 * a real result must render, never a stale timeout. While the result URL is still
 * loading (`hasResult` false), stay in `processing`.
 */
export function deriveCloudPhase(input: CloudPhaseInput): CloudJobPhase {
  const { jobId, status, hasResult, timedOut, loadError } = input;
  if (!jobId) return "idle";
  if (status === "succeeded") return hasResult ? "succeeded" : "processing";
  if (timedOut || status === "failed" || loadError !== null) return "failed";
  return "processing";
}

/** Inputs to {@link deriveDisplayError} — the failure-state fields it maps to a message. */
export interface CloudDisplayErrorInput {
  phase: CloudJobPhase;
  status: PhotoJobStatus | null;
  timedOut: boolean;
  loadError: string | null;
  /** Row-level `error_code`; the only row field that chooses the copy. */
  errorCode: string | null;
}

/**
 * The user-facing error for a `failed` phase. On a row-level `failed` the copy is
 * chosen by `error_code` alone: a known code shows its own copy, anything else
 * (null, a legacy or future value) shows {@link GENERIC_FAILED_MESSAGE}. The row's
 * `error_message` is a record for the database, not text for the user, and is
 * never shown. Before a row-level `failed` lands, the client's local timeout shows
 * {@link TIMEOUT_MESSAGE}; a result that failed to load shows its own message.
 */
export function deriveDisplayError(input: CloudDisplayErrorInput): string | null {
  const { phase, status, timedOut, loadError, errorCode } = input;
  if (phase !== "failed") return null;
  if (status === "failed") {
    return errorCode !== null && isKnownErrorCode(errorCode) ? ERROR_CODE_MESSAGES[errorCode] : GENERIC_FAILED_MESSAGE;
  }
  if (timedOut) return TIMEOUT_MESSAGE;
  return loadError ?? GENERIC_FAILED_MESSAGE;
}

/**
 * Whether Cloud AI is unavailable on this page: no path was active and enabled
 * when the page rendered, the server could not read it, or the active path's
 * provider is one this page has no mode for (change `maxim-cloud-path`). The
 * workspace then shows {@link CLOUD_UNAVAILABLE_MESSAGE} in Cloud's Process area
 * and never calls create-job (change `gpt-image-26-sunburst-delivery`,
 * Definitions), so an unknown provider never gets Bread's raw-bytes upload.
 */
export function isCloudUnavailable(activeCloudPath: Pick<ActiveCloudPath, "provider"> | null): boolean {
  return cloudPathMode(activeCloudPath) === "unavailable";
}
