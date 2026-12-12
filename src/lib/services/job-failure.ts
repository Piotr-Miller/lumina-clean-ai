/**
 * The record sentence stored in `jobs.error_message` for each failure code
 * (change `cloud-error-message-leak`, Phase 2).
 *
 * The row is readable by its owner over the Data API and Realtime, so it holds
 * app text only: a fixed sentence chosen by the code, never upstream or internal
 * text. Diagnostic detail — a thrown message, an upstream body, an HTTP status,
 * a vendor code — goes to Sentry and the Edge log instead.
 *
 * These are records, not UI copy: the page picks its own copy by `error_code`
 * (`cloud-job-decisions.ts`) and never shows this text. Each value is a constant
 * literal with no template, vendor name, status or path, so nothing a caller
 * knows can reach the row. `supabase/migrations/*_scrub_legacy_job_error_messages.sql`
 * repeats these literals; change them together.
 *
 * Imported by the app and, through the `deno.json` import map, by the Edge
 * Function. Keep it import-free apart from the type below.
 */
import type { JobErrorCode } from "@/types";

export const JOB_FAILURE_RECORD: Readonly<Record<JobErrorCode, string>> = {
  start_failed: "Cloud processing failed.",
  provider_rate_limited: "The model provider was rate-limiting requests.",
  moderation_blocked: "The model provider's safety filter blocked the result.",
  provider_timeout: "The model provider did not answer in time.",
  provider_billing_limit: "The model provider's spend or billing limit was reached.",
  replicate_failed: "The model prediction failed.",
  input_has_alpha: "The image has a transparency layer the model cannot read.",
  callback_failed: "The model result could not be stored.",
  timeout: "No result arrived before the time limit.",
  canceled: "The job was canceled by its owner.",
  abandoned: "The job stalled with no terminal event and was reclaimed.",
};
