/**
 * The Edge Sentry client's integrations (full impl review F1 and re-review F5
 * of `cloud-error-message-leak`).
 *
 * The SDK's default `Dedupe` integration drops an event that repeats the
 * PREVIOUS one in the isolate: the same message, or the same exception type,
 * value and stack, with the same fingerprint. It ignores `extra` and tags, so
 * two jobs that fail the same way in one warm isolate — the same provider 500,
 * the same dead output URL — reached Sentry as one event, and the second job's
 * detail, which no longer lives on the row, was lost.
 *
 * Every job-scoped capture here sets `extra.jobId`, so that is the line drawn:
 * an event naming a job bypasses Dedupe and always reaches Sentry; an
 * operational warning with no job (the replay guard, the sweeps, a missing
 * `waitUntil`) is deduplicated exactly as before, so a warm isolate repeating
 * it does not spend ingest quota. Grouping is unaffected: Sentry groups
 * server-side whatever the client sends.
 */
import type { Event, Integration } from "@sentry/core";

/** An event a job-scoped capture produced: it carries the job's id in `extra`. */
function namesAJob(event: Event): boolean {
  return typeof event.extra?.jobId === "string" && event.extra.jobId !== "";
}

/**
 * The default integrations with `Dedupe` wrapped so it never drops an event
 * that names a job; pass as `Sentry.init({ integrations })`.
 */
export function withJobAwareDedupe(defaults: Integration[]): Integration[] {
  return defaults.map((integration) => {
    const dedupe = integration.processEvent;
    if (integration.name !== "Dedupe" || !dedupe) return integration;
    return {
      ...integration,
      processEvent: (event, hint, client) => (namesAJob(event) ? event : dedupe.call(integration, event, hint, client)),
    };
  });
}
