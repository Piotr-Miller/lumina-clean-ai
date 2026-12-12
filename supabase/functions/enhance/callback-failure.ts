/**
 * `/callback`'s prediction-failed branch, with every side effect injected
 * (change `cloud-error-message-leak`). Side-effect-free like `replicate-create.ts`,
 * because `index.ts` runs `Sentry.init()` + `Deno.serve()` at top level and cannot
 * be imported by a test.
 *
 * Replicate's error text used to be stored on the row, which was its only
 * record. The row now gets the code alone (its record sentence), so the detail
 * is sent first: redacted over the WHOLE text and then bounded
 * (`scrubRedactString` — clipping first could cut a secret in half and leave a
 * fragment the redaction no longer recognises), logged, captured, and flushed
 * before the write, so a write that throws cannot lose it. A structured provider
 * error first has its sensitive keys redacted (`scrubRedactDeep`) and is only
 * then serialized, so an opaque value under `authorization` or `token` never
 * reaches either sink as text the string filters cannot recognise; a string that
 * is itself serialized JSON gets the same key redaction (full impl review F2).
 *
 * The Sentry message names the job, so two jobs failing the same way are two
 * distinct events, and a fingerprint of route + code keeps them in one issue
 * (full impl review F1; `./sentry-integrations.ts` lets job events past Dedupe).
 */
import type { JobErrorCode } from "@/types";
import type { PredictionFailureCode } from "../../../src/lib/services/replicate-webhook.ts";
import { keyRedactedJson } from "./redact-json.ts";
import { scrubRedactDeep, scrubRedactString } from "./sentry-scrub.ts";

/** Compile-time proof that a prediction's failure codes are `JobErrorCode`s. */
type IsJobErrorCode<T extends JobErrorCode> = T;
type PredictionJobErrorCode = IsJobErrorCode<PredictionFailureCode>;

export interface PredictionFailedDeps {
  /** The Edge log (`console.warn`). */
  warn(message: string): void;
  /** `Sentry.captureMessage`. */
  captureMessage(
    message: string,
    context: {
      level: "warning";
      tags: Record<string, string>;
      fingerprint: string[];
      extra: Record<string, unknown>;
    },
  ): void;
  /** `Sentry.flush`: the isolate may be frozen right after the response. */
  flush(): Promise<void>;
  /** The guarded failure write: a code, never text. */
  markJobFailed(cmd: { jobId: string; errorCode: JobErrorCode }): Promise<unknown>;
}

export interface PredictionFailedInput {
  jobId: string;
  /** The failed variant of `mapPredictionToOutcome`'s result. */
  outcome: { errorCode: PredictionJobErrorCode; detail: string | object };
}

/** Key-redact a structured error, then serialize it; the string filters run after. */
function detailText(detail: string | object): string {
  if (typeof detail === "string") return keyRedactedJson(detail);
  try {
    return JSON.stringify(scrubRedactDeep(detail));
  } catch {
    return "unserializable error";
  }
}

/** Log and capture the redacted detail, flush, then write the code. A failing write propagates. */
export async function handlePredictionFailed(deps: PredictionFailedDeps, input: PredictionFailedInput): Promise<void> {
  const { jobId, outcome } = input;
  const detail = scrubRedactString(detailText(outcome.detail));
  deps.warn(`enhance/callback: prediction for job ${jobId} failed (${outcome.errorCode}): ${detail}`);
  deps.captureMessage(`enhance/callback: prediction for job ${jobId} failed (${outcome.errorCode})`, {
    level: "warning",
    tags: { route: "enhance.callback" },
    fingerprint: ["enhance.callback", "prediction_failed", outcome.errorCode],
    extra: { jobId, detail },
  });
  await deps.flush();
  await deps.markJobFailed({ jobId, errorCode: outcome.errorCode });
}
