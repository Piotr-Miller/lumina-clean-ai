import { describe, expect, it } from "vitest";
import {
  classifyStartFailure,
  isAllowedOutputUrl,
  isWebhookTimestampFresh,
  mapPredictionToOutcome,
  resultExtensionFromContentType,
  verifyReplicateSignature,
  WEBHOOK_TOLERANCE_SECONDS,
} from "@/lib/services/replicate-webhook";
import { redactString } from "@/lib/observability/sentry-scrub";

// Bread's 3-channel rejection as Replicate reports it, whole and cut at the old
// 300-char row bound (change `cloud-error-message-leak`).
const TORCH_FULL = "Input size must have a shape of (*, 3, H, W). Got torch.Size([1, 4, 96, 96])";
const TORCH_TRUNCATED = "Input size must have a shape of (*, 3, H, W). Got torch.S";
/** 400 chars whose email address straddles char 300. */
const STRADDLING = "x".repeat(292) + " jane.doe@example.com " + "y".repeat(86);

/**
 * Canonical "svix" webhook test vector (the scheme Replicate uses). Proving our
 * own Web-Crypto implementation accepts this fixed vector confirms byte-level
 * compatibility with what Replicate actually signs — not just self-consistency.
 * Source: the standard-webhooks / svix reference vector.
 */
const VECTOR = {
  signingSecret: "whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw",
  webhookId: "msg_p5jXN8AQM9LWM0D4loKWxJek",
  webhookTimestamp: "1614265330",
  body: `{"test": 2432232314}`,
  signature: "v1,g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=",
};

describe("verifyReplicateSignature", () => {
  it("accepts a valid signature (canonical svix vector → Replicate-compatible)", async () => {
    const ok = await verifyReplicateSignature({
      webhookId: VECTOR.webhookId,
      webhookTimestamp: VECTOR.webhookTimestamp,
      webhookSignature: VECTOR.signature,
      body: VECTOR.body,
      signingSecret: VECTOR.signingSecret,
    });
    expect(ok).toBe(true);
  });

  it("accepts when the header carries multiple space-delimited signatures (rotation)", async () => {
    const ok = await verifyReplicateSignature({
      webhookId: VECTOR.webhookId,
      webhookTimestamp: VECTOR.webhookTimestamp,
      webhookSignature: `v1,aW52YWxpZHNpZ25hdHVyZXZhbHVlMDAwMDAwMDAwMDA= ${VECTOR.signature}`,
      body: VECTOR.body,
      signingSecret: VECTOR.signingSecret,
    });
    expect(ok).toBe(true);
  });

  it("rejects a tampered body", async () => {
    const ok = await verifyReplicateSignature({
      webhookId: VECTOR.webhookId,
      webhookTimestamp: VECTOR.webhookTimestamp,
      webhookSignature: VECTOR.signature,
      body: `{"test": 9999999999}`,
      signingSecret: VECTOR.signingSecret,
    });
    expect(ok).toBe(false);
  });

  it("rejects the wrong signing secret", async () => {
    const ok = await verifyReplicateSignature({
      webhookId: VECTOR.webhookId,
      webhookTimestamp: VECTOR.webhookTimestamp,
      webhookSignature: VECTOR.signature,
      body: VECTOR.body,
      signingSecret: "whsec_AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
    });
    expect(ok).toBe(false);
  });

  it("rejects a tampered timestamp (replay guard input)", async () => {
    const ok = await verifyReplicateSignature({
      webhookId: VECTOR.webhookId,
      webhookTimestamp: "1614265331",
      webhookSignature: VECTOR.signature,
      body: VECTOR.body,
      signingSecret: VECTOR.signingSecret,
    });
    expect(ok).toBe(false);
  });

  it("returns false (never throws) on missing headers", async () => {
    expect(
      await verifyReplicateSignature({
        webhookId: "",
        webhookTimestamp: "",
        webhookSignature: "",
        body: VECTOR.body,
        signingSecret: VECTOR.signingSecret,
      }),
    ).toBe(false);
  });

  it("ignores a non-v1 signature entry", async () => {
    const ok = await verifyReplicateSignature({
      webhookId: VECTOR.webhookId,
      webhookTimestamp: VECTOR.webhookTimestamp,
      webhookSignature: VECTOR.signature.replace("v1,", "v2,"),
      body: VECTOR.body,
      signingSecret: VECTOR.signingSecret,
    });
    expect(ok).toBe(false);
  });
});

describe("isWebhookTimestampFresh", () => {
  // Inject a fixed clock so the assertions don't depend on wall time.
  const now = 1_700_000_000;

  it("accepts a timestamp at the current second", () => {
    expect(isWebhookTimestampFresh(String(now), now)).toBe(true);
  });

  it("accepts skew within ±tolerance in both directions", () => {
    expect(isWebhookTimestampFresh(String(now - WEBHOOK_TOLERANCE_SECONDS), now)).toBe(true);
    expect(isWebhookTimestampFresh(String(now + WEBHOOK_TOLERANCE_SECONDS), now)).toBe(true);
    expect(isWebhookTimestampFresh(String(now - 60), now)).toBe(true);
  });

  it("rejects a stale (replayed) past timestamp beyond tolerance", () => {
    expect(isWebhookTimestampFresh(String(now - WEBHOOK_TOLERANCE_SECONDS - 1), now)).toBe(false);
  });

  it("rejects a future timestamp beyond tolerance", () => {
    expect(isWebhookTimestampFresh(String(now + WEBHOOK_TOLERANCE_SECONDS + 1), now)).toBe(false);
  });

  it("rejects a missing or unparseable timestamp (never throws)", () => {
    expect(isWebhookTimestampFresh("", now)).toBe(false);
    expect(isWebhookTimestampFresh("not-a-number", now)).toBe(false);
  });
});

describe("isAllowedOutputUrl", () => {
  it("accepts https *.replicate.delivery and the apex host", () => {
    expect(isAllowedOutputUrl("https://pbxt.replicate.delivery/abc/out.png")).toBe(true);
    expect(isAllowedOutputUrl("https://replicate.delivery/out.jpg")).toBe(true);
  });

  it("rejects a non-https scheme", () => {
    expect(isAllowedOutputUrl("http://pbxt.replicate.delivery/out.png")).toBe(false);
  });

  it("rejects a disallowed host", () => {
    expect(isAllowedOutputUrl("https://evil.example.com/out.png")).toBe(false);
  });

  it("rejects a look-alike host that only contains the allowed domain", () => {
    expect(isAllowedOutputUrl("https://replicate.delivery.evil.com/out.png")).toBe(false);
    expect(isAllowedOutputUrl("https://notreplicate.delivery/out.png")).toBe(false);
  });

  it("rejects a userinfo-spoofed URL (the real host is the part after @)", () => {
    expect(isAllowedOutputUrl("https://replicate.delivery@evil.com/out.png")).toBe(false);
    expect(isAllowedOutputUrl("https://user:pass@evil.com/replicate.delivery")).toBe(false);
  });

  it("rejects an unparseable URL (never throws)", () => {
    expect(isAllowedOutputUrl("not a url")).toBe(false);
    expect(isAllowedOutputUrl("")).toBe(false);
  });

  // The optional second arg is an opt-in E2E test seam (the Edge Function reads
  // E2E_ALLOWED_OUTPUT_ORIGIN Deno-side and passes it). Default-off must keep prod
  // behavior byte-identical to the replicate.delivery-only gate.
  describe("extraOrigin test seam", () => {
    const ORIGIN = "http://host.docker.internal:8787";

    it("allows a URL whose origin exactly matches the extra origin", () => {
      expect(isAllowedOutputUrl(`${ORIGIN}/output.jpg`, ORIGIN)).toBe(true);
    });

    it("is default-off: the same URL is rejected when no extra origin is passed", () => {
      expect(isAllowedOutputUrl(`${ORIGIN}/output.jpg`)).toBe(false);
    });

    it("matches by exact origin (protocol + host + port), not a string prefix", () => {
      expect(isAllowedOutputUrl("http://host.docker.internal:9999/x.jpg", ORIGIN)).toBe(false);
      expect(isAllowedOutputUrl("http://host.docker.internal:8787.evil.com/x.jpg", ORIGIN)).toBe(false);
      expect(isAllowedOutputUrl("https://host.docker.internal:8787/x.jpg", ORIGIN)).toBe(false);
    });

    it("does not weaken the replicate.delivery allowlist when set", () => {
      expect(isAllowedOutputUrl("https://pbxt.replicate.delivery/x.jpg", ORIGIN)).toBe(true);
      expect(isAllowedOutputUrl("https://evil.example.com/x.jpg", ORIGIN)).toBe(false);
    });

    it("ignores an unparseable extra origin (never throws)", () => {
      expect(isAllowedOutputUrl(`${ORIGIN}/output.jpg`, "not a url")).toBe(false);
    });
  });
});

describe("mapPredictionToOutcome", () => {
  it("maps succeeded + string output to a download action", () => {
    expect(mapPredictionToOutcome({ id: "p1", status: "succeeded", output: "https://r/out.png" })).toEqual({
      kind: "succeeded",
      outputUrl: "https://r/out.png",
    });
  });

  it("maps succeeded + array output to the first usable URL", () => {
    expect(
      mapPredictionToOutcome({ id: "p1", status: "succeeded", output: [null, "https://r/a.jpg", "https://r/b.jpg"] }),
    ).toEqual({ kind: "succeeded", outputUrl: "https://r/a.jpg" });
  });

  it("treats succeeded-without-output as a replicate_failed failure, and says why", () => {
    expect(mapPredictionToOutcome({ id: "p1", status: "succeeded", output: null })).toEqual({
      kind: "failed",
      errorCode: "replicate_failed",
      detail: "Replicate reported success but returned no output URL",
    });
  });

  it("maps any other prediction error to replicate_failed, with the text as detail", () => {
    expect(mapPredictionToOutcome({ id: "p1", status: "failed", error: "CUDA OOM" })).toEqual({
      kind: "failed",
      errorCode: "replicate_failed",
      detail: "CUDA OOM",
    });
  });

  it.each([
    ["full", TORCH_FULL],
    ["truncated", TORCH_TRUNCATED],
    ["embedded", `Traceback (most recent call last): ... RuntimeError: ${TORCH_FULL}`],
  ])("classifies the %s torch 3-channel rejection as input_has_alpha", (_label, error) => {
    expect(mapPredictionToOutcome({ id: "p1", status: "failed", error })).toEqual({
      kind: "failed",
      errorCode: "input_has_alpha",
      detail: error,
    });
  });

  it("keeps the whole error text as detail, so redaction runs before any clipping", () => {
    const outcome = mapPredictionToOutcome({ id: "p1", status: "failed", error: STRADDLING });
    if (outcome.kind !== "failed") throw new Error("expected a failure");
    expect(outcome.detail).toBe(STRADDLING);
    const redacted = redactString(STRADDLING);
    expect(redacted).toContain("[email]");
    expect(redacted).not.toMatch(/jane|example/);
    // What clipping first would have leaked:
    expect(redactString(STRADDLING.slice(0, 300))).toContain("jane.d");
  });

  it("maps canceled with no error to a failure with the fallback explanation", () => {
    expect(mapPredictionToOutcome({ id: "p1", status: "canceled" })).toEqual({
      kind: "failed",
      errorCode: "replicate_failed",
      detail: "prediction failed",
    });
  });

  it("gives a null error the same fallback explanation", () => {
    expect(mapPredictionToOutcome({ id: "p1", status: "failed", error: null })).toEqual({
      kind: "failed",
      errorCode: "replicate_failed",
      detail: "prediction failed",
    });
  });

  it("turns a scalar error into its string text", () => {
    expect(mapPredictionToOutcome({ id: "p1", status: "failed", error: 42 })).toEqual({
      kind: "failed",
      errorCode: "replicate_failed",
      detail: "42",
    });
  });

  it("hands a structured error on as the object itself, unclipped, so its keys can be redacted", () => {
    const error = { detail: "x".repeat(500), authorization: "opaque-credential" };
    expect(mapPredictionToOutcome({ id: "p1", status: "failed", error })).toEqual({
      kind: "failed",
      errorCode: "replicate_failed",
      detail: error,
    });
  });

  it("classifies a structured error on its whole serialized text", () => {
    const outcome = mapPredictionToOutcome({ id: "p1", status: "failed", error: { message: TORCH_FULL } });
    expect(outcome).toMatchObject({ kind: "failed", errorCode: "input_has_alpha" });
  });

  it("ignores non-terminal statuses (defensive — should not arrive with completed filter)", () => {
    expect(mapPredictionToOutcome({ id: "p1", status: "processing" })).toEqual({ kind: "ignore" });
    expect(mapPredictionToOutcome({})).toEqual({ kind: "ignore" });
  });
});

describe("classifyStartFailure", () => {
  it("maps a 429 to provider_rate_limited (Replicate provider rate-limit)", () => {
    expect(classifyStartFailure(429)).toBe("provider_rate_limited");
  });

  it("maps any other status to the generic start_failed", () => {
    expect(classifyStartFailure(500)).toBe("start_failed");
    expect(classifyStartFailure(422)).toBe("start_failed");
    expect(classifyStartFailure(401)).toBe("start_failed");
    expect(classifyStartFailure(0)).toBe("start_failed");
  });
});

describe("resultExtensionFromContentType", () => {
  it("maps known image content-types", () => {
    expect(resultExtensionFromContentType("image/jpeg")).toBe("jpg");
    expect(resultExtensionFromContentType("image/png")).toBe("png");
    expect(resultExtensionFromContentType("image/webp")).toBe("webp");
  });

  it("tolerates a content-type with parameters", () => {
    expect(resultExtensionFromContentType("image/png; charset=binary")).toBe("png");
  });

  it("falls back to the URL extension when content-type is missing", () => {
    expect(resultExtensionFromContentType(null, "https://r/out.png?token=abc")).toBe("png");
    expect(resultExtensionFromContentType(null, "https://r/out.jpeg")).toBe("jpg");
  });

  it("defaults to jpg when nothing is determinable", () => {
    expect(resultExtensionFromContentType(null)).toBe("jpg");
    expect(resultExtensionFromContentType("application/octet-stream", "https://r/out")).toBe("jpg");
  });
});
