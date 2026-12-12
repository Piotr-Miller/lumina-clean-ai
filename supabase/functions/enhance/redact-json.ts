/**
 * Key redaction for error text that may itself be JSON (impl review phase 2 of
 * `cloud-error-message-leak`, F4; full impl review F2). The string filters in
 * `./sentry-scrub.ts` recognise a secret by its shape, never by its key, so an
 * opaque value under `authorization` or `token` inside serialized JSON would
 * pass them. Edge-only, so it does not live in `./sentry-scrub.ts`, which
 * mirrors the app's copy byte for byte in behaviour.
 */
import { scrubRedactDeep } from "./sentry-scrub.ts";

/** A JSON object or array with its sensitive keys redacted, re-serialized; any other text unchanged. */
export function keyRedactedJson(text: string): string {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return text;
  }
  return parsed !== null && typeof parsed === "object" ? JSON.stringify(scrubRedactDeep(parsed)) : text;
}
