/**
 * Replicate webhook verification + payload mapping — a pure, dependency-free
 * module shared across the Deno boundary: imported by the Supabase Edge Function
 * (`supabase/functions/enhance/index.ts`) by relative path AND by Vitest via
 * `@/lib/services/replicate-webhook`.
 *
 * Like `bread.ts`, keep this free of `@/` imports and of any npm-/Deno-specific
 * API: it uses only Web Crypto (`crypto.subtle`), `TextEncoder`, and
 * `atob`/`btoa`, all global in both Deno and Node 22 (lesson #4). This is why
 * the function does its OWN signature check instead of pulling Replicate's
 * `validateWebhook` from esm.sh — the verification logic that runs in the
 * function stays unit-testable inside the Astro/Vitest graph.
 *
 * Signature scheme (verified against Replicate docs via Context7, 2026-06-01):
 * standard "svix" webhooks — HMAC-SHA256 over
 * `${webhook-id}.${webhook-timestamp}.${rawBody}` keyed by the base64-decoded
 * portion of the `whsec_…` signing secret, compared (base64) against each
 * space-delimited `v1,<sig>` entry of the `webhook-signature` header.
 */

const SIGNATURE_VERSION = "v1";

function base64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary);
}

/**
 * Char-level constant-time string comparison — avoids leaking the expected
 * signature through early-exit timing. A length mismatch still walks the longer
 * string so timing doesn't reveal the expected length. Named `charConstantTimeEquals`
 * to distinguish it from the digest-based `digestEquals` in the Edge Function
 * (`enhance/index.ts`) — same intent, different guarantees, must not be confused.
 */
function charConstantTimeEquals(a: string, b: string): boolean {
  const len = Math.max(a.length, b.length);
  let diff = a.length ^ b.length;
  for (let i = 0; i < len; i++) {
    diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  }
  return diff === 0;
}

export interface VerifyReplicateSignatureParams {
  /** `webhook-id` header. */
  webhookId: string;
  /** `webhook-timestamp` header (seconds since epoch, as a string). */
  webhookTimestamp: string;
  /** Raw `webhook-signature` header — space-delimited `v1,<base64>` entries. */
  webhookSignature: string;
  /** The RAW request body, byte-for-byte (do NOT re-serialize parsed JSON). */
  body: string;
  /** The `whsec_…` signing secret (REPLICATE_WEBHOOK_SIGNING_SECRET). */
  signingSecret: string;
}

/**
 * Verify a Replicate webhook signature. Returns `false` (never throws) on any
 * malformed input so the caller can answer a uniform 401.
 */
export async function verifyReplicateSignature(params: VerifyReplicateSignatureParams): Promise<boolean> {
  const { webhookId, webhookTimestamp, webhookSignature, body, signingSecret } = params;
  if (!webhookId || !webhookTimestamp || !webhookSignature || !signingSecret) return false;

  const secretB64 = signingSecret.replace(/^whsec_/, "");
  let keyBytes: Uint8Array<ArrayBuffer>;
  try {
    keyBytes = base64ToBytes(secretB64);
  } catch {
    return false;
  }

  const signedContent = `${webhookId}.${webhookTimestamp}.${body}`;
  let expected: string;
  try {
    const key = await crypto.subtle.importKey("raw", keyBytes, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(signedContent));
    expected = bytesToBase64(new Uint8Array(sig));
  } catch {
    return false;
  }

  // The header may carry several space-delimited signatures (key rotation).
  // Match the base64 portion of any `v1,<sig>` entry in constant time.
  for (const entry of webhookSignature.trim().split(/\s+/)) {
    const comma = entry.indexOf(",");
    if (comma === -1) continue;
    const version = entry.slice(0, comma);
    const candidate = entry.slice(comma + 1);
    if (version === SIGNATURE_VERSION && charConstantTimeEquals(candidate, expected)) {
      return true;
    }
  }
  return false;
}

/**
 * Replay tolerance: reject a callback whose `webhook-timestamp` is more than this
 * many seconds from server time, in EITHER direction (clock skew, not just
 * past-dated). The timestamp is part of the signed content, so a valid signature
 * over a stale timestamp is exactly a replay — this is the gate that closes it.
 */
export const WEBHOOK_TOLERANCE_SECONDS = 300;

/**
 * Freshness check for the svix `webhook-timestamp` (Unix seconds, as a string).
 * Returns `false` (never throws) for a missing/unparseable timestamp or one
 * outside ±`WEBHOOK_TOLERANCE_SECONDS` of `nowSeconds`. Kept as a sibling guard
 * (not folded into `verifyReplicateSignature`) so signature verification stays a
 * pure byte-level check, and so this gate is independently unit-testable with an
 * injected clock. `nowSeconds` defaults to the wall clock (global in Deno + Node).
 */
export function isWebhookTimestampFresh(
  webhookTimestamp: string,
  nowSeconds: number = Math.floor(Date.now() / 1000),
): boolean {
  if (!webhookTimestamp) return false;
  const ts = Number(webhookTimestamp);
  if (!Number.isFinite(ts)) return false;
  return Math.abs(nowSeconds - ts) <= WEBHOOK_TOLERANCE_SECONDS;
}

/** Subset of Replicate's prediction webhook payload the `/callback` route acts on. */
export interface ReplicatePredictionPayload {
  id?: string;
  status?: string;
  output?: unknown;
  error?: unknown;
}

/**
 * The `error_code` a failed prediction is written with. A subset of the shared
 * `JobErrorCode` union in `@/types` (checked at compile time where the Edge
 * Function consumes it, since this module stays import-free).
 */
export type PredictionFailureCode = "replicate_failed" | "input_has_alpha";

/**
 * Terminal action the `/callback` route should take for a completion payload.
 * A failure carries its code and, separately, the prediction's whole error as
 * `detail` — neither redacted nor clipped here — for the caller to redact and
 * route to the Edge log and Sentry. A structured provider error stays an object,
 * so the caller can redact sensitive keys before serializing it; a text error
 * stays its text. The row never receives `detail` (change
 * `cloud-error-message-leak`).
 */
export type PredictionOutcome =
  | { kind: "succeeded"; outputUrl: string }
  | { kind: "failed"; errorCode: PredictionFailureCode; detail: string | object }
  | { kind: "ignore" };

/**
 * Bread's rejection of a 4-channel (RGBA) input, as torch reports it:
 * `Input size must have a shape of (*, 3, H, W). Got torch.Size([1, 4, 96, 96])`.
 * An early, dimension-independent substring, so a truncated copy still matches.
 */
const TORCH_THREE_CHANNEL_SIGNATURE = "Input size must have a shape of (*, 3";

/** Bread returns a single output URI; tolerate the array-of-strings shape too. */
function firstOutputUrl(output: unknown): string | null {
  if (typeof output === "string" && output.length > 0) return output;
  if (Array.isArray(output)) {
    const first = (output as unknown[]).find((o): o is string => typeof o === "string" && o.length > 0);
    return first ?? null;
  }
  return null;
}

function errorText(error: unknown): string {
  if (typeof error === "string" && error.length > 0) return error;
  if (error != null) {
    try {
      return JSON.stringify(error);
    } catch {
      // Circular/unserializable error object — avoid '[object Object]'.
      return "unserializable error";
    }
  }
  return "prediction failed";
}

/**
 * Map a completed Replicate prediction payload to the terminal action the
 * `/callback` route should take. `webhook_events_filter: ["completed"]` means we
 * only ever see terminal states, but anything that isn't a clear success/failure
 * is defensively `ignore`d rather than mutating the row.
 */
export function mapPredictionToOutcome(payload: ReplicatePredictionPayload): PredictionOutcome {
  switch (payload.status) {
    case "succeeded": {
      const outputUrl = firstOutputUrl(payload.output);
      return outputUrl
        ? { kind: "succeeded", outputUrl }
        : {
            kind: "failed",
            errorCode: "replicate_failed",
            detail: "Replicate reported success but returned no output URL",
          };
    }
    case "failed":
    case "canceled": {
      // Classify on the whole serialized error; hand on a structured error as-is.
      const text = errorText(payload.error);
      return {
        kind: "failed",
        errorCode: text.includes(TORCH_THREE_CHANNEL_SIGNATURE) ? "input_has_alpha" : "replicate_failed",
        detail: payload.error !== null && typeof payload.error === "object" ? payload.error : text,
      };
    }
    default:
      return { kind: "ignore" };
  }
}

/** `error_code` written to the `jobs` row when the `/start` prediction-create fails. */
export type StartFailureCode = "provider_rate_limited" | "start_failed";

/**
 * Classify a `/start` prediction-create failure by HTTP status into the
 * `error_code` persisted on the row. A Replicate 429 is a provider rate-limit
 * (distinct from the create-job daily cap) and maps to `provider_rate_limited`
 * so the client can show friendly "Cloud AI is busy" copy; every other status
 * stays the generic `start_failed`. Pure + dependency-free so Vitest can prove
 * the 429 branch directly — `deno check` only proves the Edge Function compiles,
 * not that it classifies correctly.
 */
export function classifyStartFailure(status: number): StartFailureCode {
  return status === 429 ? "provider_rate_limited" : "start_failed";
}

const CONTENT_TYPE_EXTENSIONS: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/jpg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

/**
 * Pick the result object's file extension from the output's Content-Type,
 * falling back to the output URL's extension, then `jpg`. Bread returns a single
 * image URI; the result lands at `{uid}/{jobId}/result.{attemptId}.{ext}` (a
 * per-attempt key, `supabase/functions/enhance/complete.ts`).
 */
export function resultExtensionFromContentType(contentType: string | null, outputUrl?: string): string {
  if (contentType) {
    const mime = contentType.split(";")[0].trim().toLowerCase();
    if (CONTENT_TYPE_EXTENSIONS[mime]) return CONTENT_TYPE_EXTENSIONS[mime];
  }
  if (outputUrl) {
    const match = /\.([a-z0-9]{2,5})(?:\?|#|$)/i.exec(outputUrl);
    if (match) {
      const ext = match[1].toLowerCase();
      if (ext === "jpeg") return "jpg";
      if (ext === "jpg" || ext === "png" || ext === "webp") return ext;
    }
  }
  return "jpg";
}

/**
 * SSRF guard for the `/callback` output download: only fetch Replicate's real
 * output CDN. Accepts an `https:` URL whose host is `replicate.delivery` or any
 * `*.replicate.delivery` subdomain; rejects any other host, non-https scheme, or
 * unparseable URL. Pure (no I/O), so it is unit-testable from Vitest without the
 * Deno runtime; the Edge Function imports it by relative path and calls it before
 * the fetch.
 *
 * `extraOrigin` is an OPT-IN test seam: when the caller passes a non-empty
 * origin (the Edge Function reads it Deno-side from `E2E_ALLOWED_OUTPUT_ORIGIN`),
 * a URL whose `URL.origin` (protocol + host + port) EXACTLY equals that origin is
 * also allowed — letting a stubbed E2E pipeline serve the "model output" from a
 * local fixture server the function can reach. `URL.origin` equality (not a string
 * prefix) is spoof-proof: it excludes userinfo and normalizes the port, so
 * `http://host:8787` never matches `http://host:8787.evil.com` or
 * `http://user@host:8787@evil.com`. Unset/empty/unparseable → no effect, so prod
 * (which never sets the env) is byte-identical to the replicate.delivery-only gate.
 */
export function isAllowedOutputUrl(raw: string, extraOrigin?: string): boolean {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return false;
  }
  if (u.protocol === "https:" && (u.hostname === "replicate.delivery" || u.hostname.endsWith(".replicate.delivery"))) {
    return true;
  }
  if (extraOrigin) {
    let extra: URL;
    try {
      extra = new URL(extraOrigin);
    } catch {
      return false;
    }
    return u.origin === extra.origin;
  }
  return false;
}
