/**
 * sentry-integrations.test.ts — two jobs failing the same way must reach Sentry
 * as two events (full impl review F1 of `cloud-error-message-leak`), while a
 * repeated warning that names no job is still deduplicated (re-review F5).
 *
 * Runs the real `/callback` failure helper through the real Deno SDK and an
 * in-memory transport, so the SDK's own Dedupe is what is tested, not a mock.
 */
import * as Sentry from "@sentry/deno";
import { createTransport } from "@sentry/core";
import { assert, assertEquals } from "jsr:@std/assert@^1.0.8";
import { handlePredictionFailed, type PredictionFailedDeps } from "./callback-failure.ts";
import { withJobAwareDedupe } from "./sentry-integrations.ts";

type Integrations = Parameters<typeof withJobAwareDedupe>[0];

/** Init a client whose transport records each envelope; returns the recorded bodies. */
function initRecording(integrations: (defaults: Integrations) => Integrations): string[] {
  const sent: string[] = [];
  Sentry.init({
    dsn: "https://public@example.invalid/1",
    integrations,
    transport: (options) =>
      createTransport(options, (request) => {
        sent.push(typeof request.body === "string" ? request.body : new TextDecoder().decode(request.body));
        return Promise.resolve({ statusCode: 200 });
      }),
  });
  return sent;
}

function sentryDeps(): PredictionFailedDeps {
  return {
    warn: () => {},
    captureMessage: (message, context) => {
      Sentry.captureMessage(message, context);
    },
    flush: async () => {
      await Sentry.flush(2000);
    },
    markJobFailed: () => Promise.resolve(true),
  };
}

async function failTwoJobsTheSameWay(): Promise<void> {
  for (const jobId of ["job-a", "job-b"]) {
    await handlePredictionFailed(sentryDeps(), {
      jobId,
      outcome: { errorCode: "replicate_failed", detail: "CUDA out of memory" },
    });
  }
}

Deno.test({
  name: "two same-code callback failures both reach Sentry, grouped by one fingerprint",
  sanitizeOps: false,
  sanitizeResources: false,
  fn: async () => {
    const sent = initRecording(withJobAwareDedupe);
    await failTwoJobsTheSameWay();
    await Sentry.close(2000);
    assertEquals(sent.length, 2, sent.join("\n---\n"));
    assert(sent[0].includes("job-a") && sent[1].includes("job-b"), sent.join("\n---\n"));
    for (const body of sent) {
      assert(body.includes('"fingerprint":["enhance.callback","prediction_failed","replicate_failed"]'), body);
    }
  },
});

Deno.test({
  name: "the SDK's default Dedupe drops a second job's repeated exception; the job-aware wrapper keeps it",
  sanitizeOps: false,
  sanitizeResources: false,
  fn: async () => {
    // Exceptions cannot carry the job id in their text: only the client config
    // keeps a second job's identical failure (e.g. the same provider 500).
    const capture = async () => {
      for (const jobId of ["job-a", "job-b"]) {
        Sentry.captureException(new Error("failed to fetch Replicate output (404)"), { extra: { jobId } });
      }
      await Sentry.flush(2000);
    };
    const withDefaults = initRecording((defaults) => defaults);
    await capture();
    await Sentry.close(2000);
    assertEquals(withDefaults.length, 1, "control: the default Dedupe drops the second job's event");

    const withFix = initRecording(withJobAwareDedupe);
    await capture();
    await Sentry.close(2000);
    assertEquals(withFix.length, 2);
  },
});

Deno.test({
  name: "a repeated warning that names no job is still deduplicated",
  sanitizeOps: false,
  sanitizeResources: false,
  fn: async () => {
    const sent = initRecording(withJobAwareDedupe);
    for (let i = 0; i < 2; i++) {
      Sentry.captureMessage(
        "enhance/callback: rejecting webhook outside the freshness window (replay guard)",
        "warning",
      );
    }
    await Sentry.flush(2000);
    await Sentry.close(2000);
    assertEquals(sent.length, 1, sent.join("\n---\n"));
  },
});
