/**
 * callback-failure.test.ts — `/callback`'s prediction-failed branch (change
 * `cloud-error-message-leak`, Phase 2, case 2e).
 *
 * Replicate's error text used to be the row's only record of a failed
 * prediction. The row now gets the code alone, so the detail must reach the Edge
 * log and Sentry first — redacted over the WHOLE text, then bounded — and be
 * flushed before the write that could throw.
 */
import { assert, assertEquals } from "jsr:@std/assert@^1.0.8";
import { handlePredictionFailed, type PredictionFailedDeps } from "./callback-failure.ts";
import { MAX_ERROR_DETAIL_CHARS } from "./sentry-scrub.ts";

/** 400 chars whose email address straddles char 300: clipping before redacting would leave a fragment. */
const STRADDLING = "x".repeat(292) + " jane.doe@example.com " + "y".repeat(86);

function recordingDeps() {
  const order: string[] = [];
  const warns: string[] = [];
  const captured: {
    message: string;
    context: Parameters<PredictionFailedDeps["captureMessage"]>[1];
  }[] = [];
  const failed: unknown[] = [];
  const deps: PredictionFailedDeps = {
    warn: (message) => {
      order.push("warn");
      warns.push(message);
    },
    captureMessage: (message, context) => {
      order.push("capture");
      captured.push({ message, context });
    },
    flush: () => {
      order.push("flush");
      return Promise.resolve();
    },
    markJobFailed: (cmd) => {
      order.push("mark");
      failed.push(cmd);
      return Promise.resolve(true);
    },
  };
  return { deps, order, warns, captured, failed };
}

Deno.test(
  "a failed prediction's detail reaches the log and Sentry redacted and bounded; the row gets the code only",
  async () => {
    assertEquals(STRADDLING.length, 400);
    assert(
      STRADDLING.indexOf("jane") < 300 && STRADDLING.indexOf("example.com") + 11 > 300,
      "the address straddles 300",
    );
    const r = recordingDeps();
    await handlePredictionFailed(r.deps, {
      jobId: "job-1",
      outcome: { errorCode: "replicate_failed", detail: STRADDLING },
    });

    assertEquals(r.captured.length, 1);
    const { context } = r.captured[0];
    assertEquals(context.level, "warning");
    assertEquals(context.tags.route, "enhance.callback");
    assertEquals(context.fingerprint, ["enhance.callback", "prediction_failed", "replicate_failed"]);
    assert(r.captured[0].message.includes("job-1"), r.captured[0].message);
    assertEquals(context.extra.jobId, "job-1");
    const detail = context.extra.detail as string;
    assert(detail.includes("[email]"), detail);
    assert(!detail.includes("jane") && !detail.includes("example"), detail);
    assert(detail.length <= MAX_ERROR_DETAIL_CHARS + "…[truncated]".length, String(detail.length));

    assertEquals(r.warns.length, 1);
    assert(r.warns[0].includes(detail), r.warns[0]);

    assertEquals(r.failed, [{ jobId: "job-1", errorCode: "replicate_failed" }]);
    assert(r.order.indexOf("capture") < r.order.indexOf("mark"), r.order.join(","));
    assert(r.order.indexOf("flush") < r.order.indexOf("mark"), r.order.join(","));
  },
);

Deno.test("the RGBA rejection is written as input_has_alpha", async () => {
  const r = recordingDeps();
  await handlePredictionFailed(r.deps, {
    jobId: "job-2",
    outcome: {
      errorCode: "input_has_alpha",
      detail: "Input size must have a shape of (*, 3, H, W). Got torch.Size([1, 4, 96, 96])",
    },
  });
  assertEquals(r.failed, [{ jobId: "job-2", errorCode: "input_has_alpha" }]);
});

Deno.test("the write waits for the flush to settle", async () => {
  const r = recordingDeps();
  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  r.deps.flush = () => {
    r.order.push("flush");
    return held;
  };
  const done = handlePredictionFailed(r.deps, {
    jobId: "job-3",
    outcome: { errorCode: "replicate_failed", detail: "boom" },
  });
  // Let every already-resolvable microtask run; the write must still be pending.
  await new Promise((resolve) => setTimeout(resolve, 0));
  assertEquals(r.order, ["warn", "capture", "flush"]);
  assertEquals(r.failed, []);
  release();
  await done;
  assertEquals(r.order, ["warn", "capture", "flush", "mark"]);
});

Deno.test("a structured error has its sensitive keys redacted before it is serialized", async () => {
  const r = recordingDeps();
  await handlePredictionFailed(r.deps, {
    jobId: "job-4",
    outcome: {
      errorCode: "replicate_failed",
      detail: {
        message: "upstream refused",
        authorization: "opaque-credential",
        nested: { api_token: "opaque-2", api_key: "opaque-3" },
      },
    },
  });
  const detail = r.captured[0].context.extra.detail as string;
  assert(detail.includes("upstream refused"), detail);
  assert(!detail.includes("opaque"), detail);
  assert(detail.includes("[redacted]"), detail);
  assert(r.warns[0].includes(detail), r.warns[0]);
  assert(!r.warns[0].includes("opaque"), r.warns[0]);
  assertEquals(r.failed, [{ jobId: "job-4", errorCode: "replicate_failed" }]);
});

Deno.test("an error string that is serialized JSON has its sensitive keys redacted too", async () => {
  const r = recordingDeps();
  await handlePredictionFailed(r.deps, {
    jobId: "job-5",
    outcome: {
      errorCode: "replicate_failed",
      detail: JSON.stringify({
        message: "upstream refused",
        authorization: "opaque-credential",
        items: [{ token: "opaque-2" }],
      }),
    },
  });
  const detail = r.captured[0].context.extra.detail as string;
  assert(detail.includes("upstream refused"), detail);
  assert(!detail.includes("opaque"), detail);
  assert(detail.includes("[redacted]"), detail);
  assert(r.warns[0].includes(detail), r.warns[0]);
  assert(!r.warns[0].includes("opaque"), r.warns[0]);
});

Deno.test("an error string that is not a JSON object or array is kept as text", async () => {
  const r = recordingDeps();
  await handlePredictionFailed(r.deps, {
    jobId: "job-6",
    outcome: { errorCode: "replicate_failed", detail: "42" },
  });
  assertEquals(r.captured[0].context.extra.detail, "42");
});
