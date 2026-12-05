/**
 * Shared, provider-neutral completion (change `cloud-ai-provider-seam`).
 *
 * The tail both completion routes share: `/callback` for an async provider
 * (Replicate, with bytes fetched from its output URL) and the `/start`
 * background task for a sync provider (with bytes the call returned).
 *
 * 1. Upload the bytes under a PER-ATTEMPT key, so two overlapping completions
 *    of one job never write — or delete — the same object (review F3).
 * 2. Flip the row `processing → succeeded` with that key, through the guarded
 *    `markJobSucceeded` (which also deletes the source).
 * 3. Delete only this attempt's own object, and only when the loss is certain.
 *
 * Side-effect-free: storage and row writes arrive through {@link CompleteDeps}.
 */
import type { MarkJobSucceededCommand, PhotoJob } from "@/types";
import { resultExtensionFromContentType } from "../../../src/lib/services/replicate-webhook.ts";

export type CompletionOutcome = "succeeded" | "row_already_terminal" | "indeterminate";

export interface CompleteDeps {
  /** Upload to the `photos` bucket at a bucket-relative key; throws on a storage error. */
  upload(key: string, bytes: Uint8Array, contentType: string): Promise<void>;
  markSucceeded(cmd: MarkJobSucceededCommand): Promise<boolean>;
  readJob(jobId: string): Promise<PhotoJob | null>;
  /** Best-effort delete of one result object. */
  deleteResult(key: string): Promise<void>;
  /** An outcome that needs a human: logged and sent to Sentry, never thrown. */
  report(message: string, extra: Record<string, unknown>): void;
  /** Injected in tests; production uses `crypto.randomUUID`. */
  attemptId?: () => string;
}

export interface CompletionInput {
  bytes: Uint8Array;
  contentType: string | null;
  /** Fallback for the extension when the Content-Type names none (Replicate's output URL). */
  sourceUrlForExt?: string;
  /** Replicate's id, cross-checked by /callback; omitted by providers that have none. */
  replicatePredictionId?: string;
  /**
   * The model that produced the bytes, written to `jobs.model_version` with the
   * success flip. A sync provider passes it here; an async one recorded it with
   * its prediction id, so /callback omits it and the stored value stays.
   */
  modelVersion?: string;
}

export interface CompletionResult {
  outcome: CompletionOutcome;
  /** The bucket-relative key this attempt uploaded. */
  resultPath: string;
}

/**
 * The result's bucket-relative object key in bucket `photos`. It must NOT start
 * with `photos/`: the owner read policy matches `{user_id}/…`, so a prefixed key
 * would make the browser's signed read fail (review F9).
 */
export function resultObjectKey(job: Pick<PhotoJob, "id" | "user_id">, attemptId: string, ext: string): string {
  return `${job.user_id}/${job.id}/result.${attemptId}.${ext}`;
}

/**
 * Upload a result and mark the job succeeded.
 *
 * - `succeeded` — this attempt's key is stored on the row.
 * - `row_already_terminal` — a definitive loss: the row is terminal with another
 *   key or none. This attempt's own object was deleted.
 * - `indeterminate` — the success write threw and the read-back could not show
 *   the outcome (row still `processing`, missing, or the read failed). An
 *   in-flight write may still commit, so the object is KEPT and the key is
 *   reported for manual cleanup (re-review 2, F17).
 *
 * An upload error propagates. Callers must not delete the object on
 * `indeterminate` or on a thrown error: this function owns that decision.
 */
export async function completeJobWithResult(
  deps: CompleteDeps,
  job: Pick<PhotoJob, "id" | "user_id">,
  input: CompletionInput,
): Promise<CompletionResult> {
  const ext = resultExtensionFromContentType(input.contentType, input.sourceUrlForExt);
  const attemptId = (deps.attemptId ?? (() => crypto.randomUUID()))();
  const key = resultObjectKey(job, attemptId, ext);

  await deps.upload(key, input.bytes, input.contentType ?? "image/jpeg");

  const cmd: MarkJobSucceededCommand = { jobId: job.id, resultPath: key };
  if (input.replicatePredictionId !== undefined) cmd.replicatePredictionId = input.replicatePredictionId;
  if (input.modelVersion !== undefined) cmd.modelVersion = input.modelVersion;

  let flipped: boolean;
  try {
    flipped = await deps.markSucceeded(cmd);
  } catch (writeErr) {
    return await resolveThrownWrite(deps, job.id, key, writeErr);
  }
  if (!flipped) {
    // The guarded write matched no `processing` row: a watchdog, a cancel or a
    // peer completion terminalised it first. Only our own object goes.
    await deps.deleteResult(key);
    return { outcome: "row_already_terminal", resultPath: key };
  }
  return { outcome: "succeeded", resultPath: key };
}

async function resolveThrownWrite(
  deps: CompleteDeps,
  jobId: string,
  key: string,
  writeErr: unknown,
): Promise<CompletionResult> {
  const writeMessage = writeErr instanceof Error ? writeErr.message : String(writeErr);
  let row: PhotoJob | null;
  try {
    row = await deps.readJob(jobId);
  } catch (readErr) {
    deps.report(
      `complete: success write for job ${jobId} threw and the read-back failed; result object ${key} kept ` +
        `for manual cleanup`,
      { jobId, resultPath: key, writeError: writeMessage, readError: String(readErr) },
    );
    return { outcome: "indeterminate", resultPath: key };
  }
  if (row && row.result_path === key) {
    // The write committed before the error surfaced: the object is the result.
    return { outcome: "succeeded", resultPath: key };
  }
  if (row && (row.status === "succeeded" || row.status === "failed")) {
    // Terminal with another key or none: this attempt definitively lost.
    await deps.deleteResult(key);
    return { outcome: "row_already_terminal", resultPath: key };
  }
  deps.report(
    `complete: success write for job ${jobId} threw and the row is ${row ? row.status : "missing"}; ` +
      `the write may still commit, so result object ${key} is kept for manual cleanup`,
    { jobId, resultPath: key, writeError: writeMessage, rowStatus: row?.status ?? null },
  );
  return { outcome: "indeterminate", resultPath: key };
}
