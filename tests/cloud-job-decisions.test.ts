import { describe, expect, it } from "vitest";
import {
  deriveCloudPhase,
  deriveDisplayError,
  isAlphaInputFailure,
  isTerminalStatus,
  shouldArmProcessingBudget,
  shouldCancelInFlight,
  shouldFailAfterQueuedReRead,
  TIMEOUT_MESSAGE,
  GENERIC_FAILED_MESSAGE,
  PROVIDER_RATE_LIMITED_MESSAGE,
  RGBA_ALPHA_MESSAGE,
  MODERATION_BLOCKED_MESSAGE,
  PROVIDER_TIMEOUT_MESSAGE,
  PROVIDER_BILLING_LIMIT_MESSAGE,
  CLOUD_UNAVAILABLE_MESSAGE,
  isCloudUnavailable,
  JOB_SNAPSHOT_COLUMNS,
  toJobSnapshot,
} from "@/components/hooks/cloud-job-decisions";
import { STRINGS } from "@/lib/enhance-strings";
import type { JobErrorCode } from "@/types";

/**
 * Deterministic coverage for `useCloudJob`'s test-plan §2 Risk #6 decision logic,
 * extracted into pure predicates (Phase 1). Per the R6 guidance these assert the
 * DECISION (fail vs re-read vs render) under late/out-of-order state — never a
 * timer's numeric value. The async wiring (catch-up read firing on SUBSCRIBED, the
 * live re-read call) deliberately stays E2E-covered; here we pin the choices it makes.
 */

// deriveCloudPhase needs every field; this keeps each case to the field under test.
function phaseInput(over: Partial<Parameters<typeof deriveCloudPhase>[0]> = {}) {
  return { jobId: "job-1", status: null, hasResult: false, timedOut: false, loadError: null, ...over };
}

describe("deriveCloudPhase", () => {
  it("succeeded wins even when a timeout watchdog also fired (the rare race)", () => {
    expect(deriveCloudPhase(phaseInput({ status: "succeeded", hasResult: true, timedOut: true }))).toBe("succeeded");
  });

  it("stays processing while a succeeded result's URL is still loading", () => {
    expect(deriveCloudPhase(phaseInput({ status: "succeeded", hasResult: false }))).toBe("processing");
  });

  it("is failed on a load error", () => {
    expect(deriveCloudPhase(phaseInput({ status: "processing", loadError: "boom" }))).toBe("failed");
  });

  it("is failed on a row-level failed status", () => {
    expect(deriveCloudPhase(phaseInput({ status: "failed" }))).toBe("failed");
  });

  it("is failed on a timeout", () => {
    expect(deriveCloudPhase(phaseInput({ status: "processing", timedOut: true }))).toBe("failed");
  });

  it("is idle before submit (no jobId), even if a stale status lingers", () => {
    expect(deriveCloudPhase(phaseInput({ jobId: null, status: "succeeded", hasResult: true }))).toBe("idle");
  });

  it("is processing while queued/processing with no terminal signal", () => {
    expect(deriveCloudPhase(phaseInput({ status: "queued" }))).toBe("processing");
    expect(deriveCloudPhase(phaseInput({ status: "processing" }))).toBe("processing");
  });
});

describe("deriveDisplayError", () => {
  it("returns null when the phase is not failed", () => {
    expect(
      deriveDisplayError({
        phase: "processing",
        status: "processing",
        timedOut: false,
        loadError: null,
        errorCode: null,
      }),
    ).toBeNull();
    expect(
      deriveDisplayError({
        phase: "succeeded",
        status: "succeeded",
        timedOut: false,
        loadError: null,
        errorCode: null,
      }),
    ).toBeNull();
  });

  it("shows the timeout message on a client-side timeout (row not yet failed)", () => {
    expect(
      deriveDisplayError({ phase: "failed", status: "processing", timedOut: true, loadError: null, errorCode: null }),
    ).toBe(TIMEOUT_MESSAGE);
  });

  it("falls back to the load-error message, else generic", () => {
    expect(
      deriveDisplayError({
        phase: "failed",
        status: "succeeded",
        timedOut: false,
        loadError: "decode failed",
        errorCode: null,
      }),
    ).toBe("decode failed");
    expect(
      deriveDisplayError({ phase: "failed", status: null, timedOut: false, loadError: null, errorCode: null }),
    ).toBe(GENERIC_FAILED_MESSAGE);
  });

  it("pins the user-facing timeout copy (Risk #1 contract)", () => {
    expect(TIMEOUT_MESSAGE).toBe("Cloud processing took too long. Please try again.");
  });
});

/**
 * Change `cloud-error-message-leak`: on a row-level `failed` the page picks its
 * copy by `error_code` alone. The row's `error_message` rides along on these
 * inputs on purpose — a legacy row still carries raw upstream text, and none of
 * it may reach the screen.
 */
describe("failure copy is chosen by error_code, never by the row's text", () => {
  // Raw text observed (or possible) in legacy rows.
  const SIGNAL_TIMED_OUT = "Signal timed out.";
  const BAD_GATEWAY_HTML =
    "Replicate predictions.create failed (502): <html><head><title>502 Bad Gateway</title></head><body>cloudflare</body></html>";
  const RGBA_TORCH_TEXT = "Input size must have a shape of (*, 3, H, W). Got torch.Size([1, 4, 96, 96])";

  /** A failed row as the hook holds it: code plus whatever text a legacy writer left. */
  function failedRow(errorCode: string | null, legacyMessage: string | null = SIGNAL_TIMED_OUT) {
    const row = {
      phase: "failed" as const,
      status: "failed" as const,
      timedOut: false,
      loadError: null,
      errorCode,
      errorMessage: legacyMessage,
    };
    return deriveDisplayError(row);
  }

  // 1a — every known code, exhaustively: a code added to `JobErrorCode` without
  // an entry here is a type error.
  const EXPECTED_COPY: Readonly<Record<JobErrorCode, string>> = {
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

  it.each(Object.entries(EXPECTED_COPY))("1a: %s shows its own copy, whatever the row says", (code, copy) => {
    expect(failedRow(code, SIGNAL_TIMED_OUT)).toBe(copy);
    expect(failedRow(code, BAD_GATEWAY_HTML)).toBe(copy);
    expect(failedRow(code, null)).toBe(copy);
  });

  it("1a: start_failed reads the same before or after the claim — the generic copy, no cap statement", () => {
    expect(failedRow("start_failed")).toBe("Cloud processing failed. Please try again.");
  });

  it("1a: a timeout row shows the frozen timeout copy (the stall spec's text)", () => {
    expect(failedRow("timeout")).toBe("Cloud processing took too long. Please try again.");
  });

  it("1b: a null code shows the generic copy, never `Signal timed out.`", () => {
    expect(failedRow(null, SIGNAL_TIMED_OUT)).toBe(GENERIC_FAILED_MESSAGE);
    expect(failedRow(null, null)).toBe(GENERIC_FAILED_MESSAGE);
  });

  it("1b: a code outside the union shows the generic copy", () => {
    expect(failedRow("foo", SIGNAL_TIMED_OUT)).toBe(GENERIC_FAILED_MESSAGE);
  });

  it("1b: an inherited Object property name is not a known code", () => {
    expect(failedRow("toString", SIGNAL_TIMED_OUT)).toBe(GENERIC_FAILED_MESSAGE);
    expect(failedRow("__proto__", SIGNAL_TIMED_OUT)).toBe(GENERIC_FAILED_MESSAGE);
  });

  it("1b: a legacy start_failed row holding a 502 HTML page shows the generic copy", () => {
    expect(failedRow("start_failed", BAD_GATEWAY_HTML)).toBe(GENERIC_FAILED_MESSAGE);
  });

  it("1b: a legacy replicate_failed row holding the torch text shows the generic copy, not the RGBA copy", () => {
    expect(failedRow("replicate_failed", RGBA_TORCH_TEXT)).toBe(GENERIC_FAILED_MESSAGE);
  });
});

describe("isAlphaInputFailure (1c)", () => {
  it("is true for a failed input_has_alpha job", () => {
    expect(isAlphaInputFailure("failed", "input_has_alpha")).toBe(true);
  });

  it("is false for a legacy replicate_failed row, whatever text it holds", () => {
    expect(isAlphaInputFailure("failed", "replicate_failed")).toBe(false);
  });

  it("is false outside the failed phase", () => {
    expect(isAlphaInputFailure("processing", "input_has_alpha")).toBe(false);
    expect(isAlphaInputFailure("succeeded", "input_has_alpha")).toBe(false);
    expect(isAlphaInputFailure("idle", "input_has_alpha")).toBe(false);
  });

  it("is false for other codes and a null code", () => {
    expect(isAlphaInputFailure("failed", "start_failed")).toBe(false);
    expect(isAlphaInputFailure("failed", null)).toBe(false);
  });
});

describe("shouldFailAfterQueuedReRead — the load-bearing #6 decision", () => {
  it("fails only a row still queued or genuinely absent at the deadline", () => {
    expect(shouldFailAfterQueuedReRead("queued")).toBe(true);
    expect(shouldFailAfterQueuedReRead(null)).toBe(true);
  });

  it("NEVER fails a row that advanced — a cold boot that reached processing survives", () => {
    expect(shouldFailAfterQueuedReRead("processing")).toBe(false);
    expect(shouldFailAfterQueuedReRead("succeeded")).toBe(false);
    expect(shouldFailAfterQueuedReRead("failed")).toBe(false);
  });
});

describe("shouldArmProcessingBudget", () => {
  it("arms the long budget on the first processing", () => {
    expect(shouldArmProcessingBudget("processing", false)).toBe(true);
  });

  it("arms at most once — a repeated processing event does not re-arm", () => {
    expect(shouldArmProcessingBudget("processing", true)).toBe(false);
  });

  it("does not arm on a non-processing status", () => {
    expect(shouldArmProcessingBudget("queued", false)).toBe(false);
    expect(shouldArmProcessingBudget("succeeded", false)).toBe(false);
  });
});

describe("isTerminalStatus", () => {
  it("is terminal for succeeded and failed", () => {
    expect(isTerminalStatus("succeeded")).toBe(true);
    expect(isTerminalStatus("failed")).toBe(true);
  });

  it("is not terminal for queued and processing", () => {
    expect(isTerminalStatus("queued")).toBe(false);
    expect(isTerminalStatus("processing")).toBe(false);
  });
});

describe("shouldCancelInFlight", () => {
  it("fires the backend cancel only for an in-flight job with an id", () => {
    expect(shouldCancelInFlight("processing", "job-1")).toBe(true);
  });

  it("does not fire without a job id — nothing is running to cancel", () => {
    expect(shouldCancelInFlight("processing", null)).toBe(false);
  });

  it("does not fire outside the processing phase (idle/succeeded/failed keep the pure reset)", () => {
    expect(shouldCancelInFlight("idle", "job-1")).toBe(false);
    expect(shouldCancelInFlight("succeeded", "job-1")).toBe(false);
    expect(shouldCancelInFlight("failed", "job-1")).toBe(false);
  });
});

describe("Sunburst failure codes (change gpt-image-26-sunburst-delivery)", () => {
  function failedRow(errorCode: string | null) {
    return deriveDisplayError({ phase: "failed", status: "failed", timedOut: false, loadError: null, errorCode });
  }

  it("moderation_blocked → the safety-filter copy (round-2 text)", () => {
    expect(failedRow("moderation_blocked")).toBe(MODERATION_BLOCKED_MESSAGE);
    expect(MODERATION_BLOCKED_MESSAGE).toContain("safety filter");
  });

  it("provider_timeout → the existing timeout copy", () => {
    expect(failedRow("provider_timeout")).toBe(PROVIDER_TIMEOUT_MESSAGE);
    expect(PROVIDER_TIMEOUT_MESSAGE).toBe(TIMEOUT_MESSAGE);
  });

  it("provider_billing_limit → the temporarily-unavailable copy, never 'busy'", () => {
    expect(failedRow("provider_billing_limit")).toBe(PROVIDER_BILLING_LIMIT_MESSAGE);
    expect(PROVIDER_BILLING_LIMIT_MESSAGE).not.toBe(PROVIDER_RATE_LIMITED_MESSAGE);
  });

  it("provider_rate_limited keeps its busy copy", () => {
    expect(failedRow("provider_rate_limited")).toBe(PROVIDER_RATE_LIMITED_MESSAGE);
  });
});

describe("isCloudUnavailable", () => {
  it("a null active path is unavailable, and its copy is the maintenance (cloud_paused) text", () => {
    expect(isCloudUnavailable(null)).toBe(true);
    expect(CLOUD_UNAVAILABLE_MESSAGE).toBe(STRINGS.uploadErrors.route.cloud_paused);
  });

  it("an active path with a known provider is available", () => {
    expect(isCloudUnavailable({ provider: "replicate" })).toBe(false);
    expect(isCloudUnavailable({ provider: "openai" })).toBe(false);
    expect(isCloudUnavailable({ provider: "replicate-maxim" })).toBe(false);
  });

  it("an active path with a provider this page does not know is unavailable (change maxim-cloud-path)", () => {
    for (const provider of ["replicate_maxim", "Replicate-MAXIM", "stability", "", "toString", "__proto__"]) {
      expect(isCloudUnavailable({ provider }), provider).toBe(true);
    }
  });
});

describe("job row snapshot (review F1: the failure code survives both delivery paths)", () => {
  it("the catch-up read selects error_code alongside status and result_path", () => {
    const columns = JOB_SNAPSHOT_COLUMNS.split(",").map((c) => c.trim());
    expect(columns).toEqual(expect.arrayContaining(["status", "result_path", "error_code"]));
    expect(columns).not.toContain("error_message");
  });

  it("a row that is already failed with moderation_blocked shows the moderation copy", () => {
    const snap = toJobSnapshot({ status: "failed", result_path: null, error_code: "moderation_blocked" });
    const phase = deriveCloudPhase(phaseInput({ status: snap.status }));
    expect(phase).toBe("failed");
    expect(
      deriveDisplayError({ phase, status: snap.status, timedOut: false, loadError: null, errorCode: snap.errorCode }),
    ).toBe(MODERATION_BLOCKED_MESSAGE);
  });

  it("carries status and result path unchanged for a succeeded row", () => {
    expect(toJobSnapshot({ status: "succeeded", result_path: "u/j/result.png", error_code: null })).toEqual({
      status: "succeeded",
      resultPath: "u/j/result.png",
      errorCode: null,
    });
  });
});
