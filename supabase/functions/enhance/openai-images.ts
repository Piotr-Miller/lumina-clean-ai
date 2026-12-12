/**
 * GPT-Image-2.6 Sunburst on OpenAI's `/v1/images/edits` — the env-free core
 * (change `gpt-image-26-sunburst-delivery`).
 *
 * Everything the `openai` provider needs that can be tested without network or
 * env: the study's recipe, the size rule, header parsing, the multipart body,
 * response parsing, error classification and the usage estimate. The provider
 * in `providers.ts` is wiring around this module, the same env-free-core split
 * as `replicate-create.ts`.
 *
 * The rule that shapes the error helpers: a thrown message is diagnostic detail.
 * `runPipeline` captures it to Sentry and writes only the job's code to the row,
 * whose text is that code's record sentence (change `cloud-error-message-leak`).
 * {@link failureMessage} is still a fixed sentence plus the HTTP status and a
 * sanitised `error.code`, so Sentry gets the status and code without OpenAI's
 * own `error.message`, which goes only to the Edge log ({@link openAiDetail}).
 */
import { requestSize, type SunburstSize } from "../../../src/lib/services/sunburst-size.ts";
import { keyRedactedJson } from "./redact-json.ts";
import { scrubRedactString } from "./sentry-scrub.ts";

export {
  requestSize,
  roundHalfEven,
  SUNBURST_MAX_ASPECT,
  SUNBURST_MAX_EDGE,
  SUNBURST_MAX_PIXELS,
  SUNBURST_MIN_PIXELS,
  SUNBURST_SIZE_MULTIPLE,
  type SunburstSize,
  type SunburstSizeRefusal,
} from "../../../src/lib/services/sunburst-size.ts";

/**
 * The study's recipe (`scripts/gpt26/configs/gpt26-wider.json`), owner decision
 * 2026-12-04. The prompt is copied byte for byte; `openai-images.test.ts`
 * checks it and the scalar fields against that config.
 */
export const SUNBURST_RECIPE = {
  model: "gpt-image-2.6-sunburst",
  prompt:
    "Enhance this low-light photo: reduce noise and correct the exposure while keeping it a natural night scene. Preserve every detail exactly as it is: all text and lettering, faces, geometry and the colours of the light sources. Do not add, remove or change any content. Keep a dark night sky dark: do not turn a black sky blue and do not add clouds, stars or aurora bands that are not clearly visible in the original. Do not sharpen or reshape aurora. Preserve the original shape, colour and glow of neon lights. Do not reconstruct missing or ambiguous neon strokes or lettering.",
  quality: "high",
  output_format: "png",
  n: 1,
  complexity: "low",
  moderation: "auto",
} as const;

export const OPENAI_DEFAULT_BASE_URL = "https://api.openai.com";
export const OPENAI_EDITS_PATH = "/v1/images/edits";

/**
 * The one OpenAI call's budget, started just before the `fetch` (source download
 * and header parsing come first). The Edge worker's 150 s wall clock still
 * bounds the whole task; the client watchdog and `/reap` are the backstop.
 */
export const OPENAI_CALL_TIMEOUT_MS = 120_000;

/**
 * The decoded result's cap: the `photos` bucket's `file_size_limit`
 * (`supabase/migrations/20260528120100_create_photos_storage.sql`), so an image
 * that passes here cannot fail later at upload (impl review phase 3, F5).
 */
export const MAX_RESULT_BYTES = 25_000_000;

/** `b64_json` cap, checked before decoding: the base64 length of {@link MAX_RESULT_BYTES}. */
export const MAX_B64_JSON_CHARS = Math.ceil(MAX_RESULT_BYTES / 3) * 4;

/**
 * Cap on the whole response body, enforced WHILE it is read (`body-cap.ts`),
 * before `JSON.parse`: the image plus generous room for the envelope.
 */
export const MAX_RESPONSE_BYTES = MAX_B64_JSON_CHARS + 1_000_000;

/** How much of OpenAI's `error.message` reaches the Edge log. */
export const MAX_OPENAI_DETAIL_CHARS = 200;

/**
 * `error.code` values that mean a spend or billing limit, not a rate limit
 * (OpenAI spend-limits, rate-limits and error-codes guides, read 2026-12-04;
 * `change.md`, plan-review F3). Matched exactly, never as a substring.
 */
export const BILLING_LIMIT_CODES: ReadonlySet<string> = new Set([
  "project_spend_limit_exceeded",
  "organization_spend_limit_exceeded",
  "api_key_spend_limit_exceeded",
  "credit_balance_exhausted",
  "insufficient_quota",
  "billing_hard_limit_reached",
]);

export type SunburstFailureCode =
  "moderation_blocked" | "provider_timeout" | "provider_billing_limit" | "provider_rate_limited" | "start_failed";

/** What the provider alerts the owner with when a billing limit is reached. */
export const BILLING_LIMIT_ALERT =
  "OpenAI spend or billing limit reached: every Sunburst job fails until the limit is raised";

// --- image headers -------------------------------------------------------

/**
 * Width and height from a JPEG SOF segment or a PNG IHDR chunk, without
 * decoding. Throws on anything else, including a JPEG whose SOF is missing.
 */
export function readImageDimensions(bytes: Uint8Array): SunburstSize {
  if (
    bytes.length >= 24 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    const chunk = String.fromCharCode(bytes[12], bytes[13], bytes[14], bytes[15]);
    if (chunk !== "IHDR") throw new Error("PNG: the first chunk is not IHDR");
    return positive(readUint32(bytes, 16), readUint32(bytes, 20), "PNG");
  }
  if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    let i = 2;
    while (i < bytes.length) {
      if (bytes[i] !== 0xff) throw new Error(`JPEG: expected a marker at byte ${i}`);
      // Fill bytes: any number of 0xFF may precede a marker.
      while (i < bytes.length && bytes[i] === 0xff) i++;
      if (i >= bytes.length) break;
      const marker = bytes[i];
      i++;
      // Markers with no length field.
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
      if (marker === 0xd9 || marker === 0xda) break; // EOI, or SOS before any SOF
      if (i + 2 > bytes.length) break;
      const length = (bytes[i] << 8) | bytes[i + 1];
      if (length < 2) throw new Error(`JPEG: segment 0x${marker.toString(16)} has length ${length}`);
      // SOF0–SOF15, excluding DHT (C4), JPG (C8) and DAC (CC).
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        if (i + 7 > bytes.length) break;
        const height = (bytes[i + 3] << 8) | bytes[i + 4];
        const width = (bytes[i + 5] << 8) | bytes[i + 6];
        return positive(width, height, "JPEG");
      }
      i += length;
    }
    throw new Error("JPEG: no frame header (SOF) found");
  }
  throw new Error("unsupported image: neither a JPEG nor a PNG");
}

function readUint32(bytes: Uint8Array, offset: number): number {
  return ((bytes[offset] << 24) >>> 0) + (bytes[offset + 1] << 16) + (bytes[offset + 2] << 8) + bytes[offset + 3];
}

function positive(width: number, height: number, kind: string): SunburstSize {
  if (width <= 0 || height <= 0) throw new Error(`${kind}: header declares ${width}×${height}`);
  return { width, height };
}

// --- request -------------------------------------------------------------

/** The multipart body, fields in the study's order (`run-candidate.py:403-407`), file part `image`. */
export function buildEditsForm(bytes: Uint8Array, contentType: string, size: SunburstSize): FormData {
  const form = new FormData();
  form.append("model", SUNBURST_RECIPE.model);
  form.append("prompt", SUNBURST_RECIPE.prompt);
  form.append("size", `${size.width}x${size.height}`);
  form.append("quality", SUNBURST_RECIPE.quality);
  form.append("output_format", SUNBURST_RECIPE.output_format);
  form.append("n", String(SUNBURST_RECIPE.n));
  form.append("complexity", SUNBURST_RECIPE.complexity);
  form.append("moderation", SUNBURST_RECIPE.moderation);
  const ext = contentType === "image/png" ? "png" : "jpg";
  form.append("image", new Blob([bytes as BlobPart], { type: contentType }), `source.${ext}`);
  return form;
}

// --- response ------------------------------------------------------------

/** Token counts as OpenAI reports them; only these fields are read or logged. */
export interface OpenAiUsage {
  input_tokens?: number;
  output_tokens?: number;
  total_tokens?: number;
  input_tokens_details?: { image_tokens?: number; text_tokens?: number };
  output_tokens_details?: { image_tokens?: number; text_tokens?: number };
}

export interface ParsedEdit {
  bytes: Uint8Array;
  usage: OpenAiUsage | null;
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/**
 * The PNG bytes of a successful response. Checks, in order: `data[0].b64_json`
 * is a string, its length is within {@link MAX_B64_JSON_CHARS} (before any
 * decoding), it decodes to at most {@link MAX_RESULT_BYTES}, it is a
 * structurally complete PNG ({@link checkPngStructure}), and its IHDR equals the
 * requested size. Throws a plain `Error` (recorded as `start_failed`) with
 * app-written text.
 */
export function parseEditsResponse(json: unknown, size: SunburstSize): ParsedEdit {
  const data = (json as { data?: unknown } | null)?.data;
  const first = Array.isArray(data) ? (data[0] as { b64_json?: unknown } | undefined) : undefined;
  const b64 = first?.b64_json;
  if (typeof b64 !== "string" || b64.length === 0) {
    throw new Error("OpenAI response carried no image (data[0].b64_json missing)");
  }
  if (b64.length > MAX_B64_JSON_CHARS) {
    throw new Error(`OpenAI image is too large: ${b64.length} base64 chars, the cap is ${MAX_B64_JSON_CHARS}`);
  }
  let bytes: Uint8Array;
  try {
    bytes = decodeBase64(b64);
  } catch {
    throw new Error("OpenAI image is not valid base64");
  }
  if (bytes.length > MAX_RESULT_BYTES) {
    throw new Error(`OpenAI image is too large: ${bytes.length} bytes, the cap is ${MAX_RESULT_BYTES}`);
  }
  if (bytes.length < 24 || PNG_SIGNATURE.some((b, i) => bytes[i] !== b)) {
    throw new Error("OpenAI image is not a PNG");
  }
  checkPngStructure(bytes);
  const got = readImageDimensions(bytes);
  if (got.width !== size.width || got.height !== size.height) {
    throw new Error(`OpenAI image is ${got.width}×${got.height}, the request asked for ${size.width}×${size.height}`);
  }
  return { bytes, usage: pickUsage((json as { usage?: unknown }).usage) };
}

/**
 * Walk the PNG's chunk list without decompressing (impl review phase 3, F5):
 * IHDR first with its 13-byte body, at least one IDAT, IEND last with an empty
 * body, and every length within the buffer, with nothing after IEND. A
 * truncated or header-only file fails here. CRCs and pixel data are not checked.
 */
export function checkPngStructure(bytes: Uint8Array): void {
  let offset = PNG_SIGNATURE.length;
  let index = 0;
  let sawIdat = false;
  while (offset < bytes.length) {
    if (offset + 12 > bytes.length) throw new Error("OpenAI image is a truncated PNG (chunk header cut off)");
    const length = readUint32(bytes, offset);
    const type = String.fromCharCode(bytes[offset + 4], bytes[offset + 5], bytes[offset + 6], bytes[offset + 7]);
    if (length > 0x7fffffff || offset + 12 + length > bytes.length) {
      throw new Error(`OpenAI image is a truncated PNG (chunk ${index} overruns the file)`);
    }
    if (index === 0 && (type !== "IHDR" || length !== 13)) {
      throw new Error("OpenAI image is not a valid PNG (IHDR is not the first chunk)");
    }
    if (type === "IDAT") sawIdat = true;
    offset += 12 + length;
    index++;
    if (type === "IEND") {
      if (length !== 0) throw new Error("OpenAI image is not a valid PNG (IEND carries data)");
      if (!sawIdat) throw new Error("OpenAI image is not a valid PNG (no image data)");
      if (offset !== bytes.length) throw new Error("OpenAI image is not a valid PNG (bytes after IEND)");
      return;
    }
  }
  throw new Error("OpenAI image is a truncated PNG (no IEND)");
}

function decodeBase64(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

/** Copy only the numeric token fields, so a log line never carries anything else OpenAI sent. */
export function pickUsage(raw: unknown): OpenAiUsage | null {
  if (!raw || typeof raw !== "object") return null;
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : undefined);
  const details = (v: unknown) => {
    if (!v || typeof v !== "object") return undefined;
    const d = v as Record<string, unknown>;
    return { image_tokens: num(d.image_tokens), text_tokens: num(d.text_tokens) };
  };
  const u = raw as Record<string, unknown>;
  return {
    input_tokens: num(u.input_tokens),
    output_tokens: num(u.output_tokens),
    total_tokens: num(u.total_tokens),
    input_tokens_details: details(u.input_tokens_details),
    output_tokens_details: details(u.output_tokens_details),
  };
}

// --- failures ------------------------------------------------------------

/** OpenAI's error envelope fields, read defensively from a parsed body (or `null`). */
export function openAiError(body: unknown): { code: string | null; type: string | null; message: string | null } {
  const err = (body as { error?: unknown } | null)?.error;
  if (!err || typeof err !== "object") return { code: null, type: null, message: null };
  const e = err as Record<string, unknown>;
  return {
    code: typeof e.code === "string" ? e.code : null,
    type: typeof e.type === "string" ? e.type : null,
    message: typeof e.message === "string" ? e.message : null,
  };
}

/** Map a non-2xx answer to a job error code (`plan.md` Definitions, "Sunburst failure codes"). */
export function classifyOpenAiFailure(status: number, body: unknown): SunburstFailureCode {
  const { code, type } = openAiError(body);
  if (status === 400 && code === "moderation_blocked") return "moderation_blocked";
  if ((code !== null && BILLING_LIMIT_CODES.has(code)) || type === "insufficient_quota") {
    return "provider_billing_limit";
  }
  if (status === 429) return "provider_rate_limited";
  return "start_failed";
}

/**
 * OpenAI's `error.code` as it may appear in an app-written message: a plain
 * identifier, or `unknown`. A code is OpenAI text too, so anything that is not
 * a short identifier is dropped rather than echoed.
 */
export function safeOpenAiCode(code: string | null): string {
  return code !== null && /^[a-z0-9_.-]{1,64}$/i.test(code) ? code : "unknown";
}

const FAILURE_SENTENCES: Record<SunburstFailureCode, string> = {
  moderation_blocked: "The provider's safety filter blocked this result.",
  provider_timeout: "The provider did not answer in time.",
  provider_billing_limit: "The provider's spend or billing limit has been reached.",
  provider_rate_limited: "The provider is rate-limiting requests.",
  start_failed: "The provider call failed.",
};

/**
 * The fixed sentence the provider throws: diagnostic detail for Sentry and the
 * `/start` answer, never row text. It never includes OpenAI's `error.message`.
 */
export function failureMessage(code: SunburstFailureCode, status: number | null, openAiCode: string | null): string {
  const detail = status === null ? "no HTTP answer" : `HTTP ${status}, code ${safeOpenAiCode(openAiCode)}`;
  return `Sunburst: ${FAILURE_SENTENCES[code]} (${detail})`;
}

/**
 * The bounded OpenAI detail for the Edge log only — never for the job row.
 * One line, each OpenAI field scrubbed whole and then bounded, then the shared scrub: API keys and
 * URL queries redacted, the whole line bounded (impl review phase 3, F6). A
 * field that is itself JSON (message, raw text, code or type) has its
 * sensitive keys redacted first (full impl review F2, F9).
 */
export function openAiDetail(status: number, body: unknown, rawText: string): string {
  const { code, type, message } = openAiError(body);
  // Scrub each whole field before its cap: a cut through a token can leave a
  // prefix shorter than the scrubber's minimum (full impl review F8).
  const field = (v: string | null, max: number) =>
    v === null ? "none" : scrubRedactString(oneLine(keyRedactedJson(v))).slice(0, max);
  const line =
    `HTTP ${status}, code ${field(code, 64)}, type ${field(type, 64)}: ` +
    field(message ?? rawText, MAX_OPENAI_DETAIL_CHARS);
  // Redacts keys and URL queries, then bounds the line at MAX_ERROR_DETAIL_CHARS.
  return scrubRedactString(line);
}

/** Collapse every whitespace run, line breaks included, to one space. */
function oneLine(s: string): string {
  return s.replace(/\s+/g, " ").trim();
}

// --- cost ----------------------------------------------------------------

/** The study's rates (`gpt26-wider.json` `cost_bound`), USD per million tokens. */
export const SUNBURST_RATES = {
  outputImagePerMillion: 30,
  inputImagePerMillion: 8,
  inputTextPerMillion: 10,
} as const;

/**
 * The cost a response's usage implies, at the study's rates
 * (`run-candidate.py` `actual_cost`), or `null` when a count is missing.
 */
export function estimateUsd(usage: OpenAiUsage | null): number | null {
  if (!usage) return null;
  const out = usage.output_tokens_details?.image_tokens ?? usage.output_tokens;
  const img = usage.input_tokens_details?.image_tokens;
  const txt = usage.input_tokens_details?.text_tokens;
  if (out === undefined || img === undefined || txt === undefined) return null;
  const usd =
    (out * SUNBURST_RATES.outputImagePerMillion +
      img * SUNBURST_RATES.inputImagePerMillion +
      txt * SUNBURST_RATES.inputTextPerMillion) /
    1e6;
  return Math.round(usd * 1e6) / 1e6;
}

// --- base URL ------------------------------------------------------------

/** Local/CI-only seam that points the provider at a stub — **never set it in production.** */
export const E2E_OPENAI_BASE_URL_ENV = "E2E_OPENAI_BASE_URL";

const STUB_HOSTS: ReadonlySet<string> = new Set(["localhost", "127.0.0.1", "[::1]", "host.docker.internal"]);

/**
 * The origin the provider calls. Unset → OpenAI. Set → honoured only as a
 * plain-`http:` loopback or `host.docker.internal` origin; anything else throws,
 * so a mis-set secret can never send the real key to an arbitrary host.
 */
export function resolveOpenAiBaseUrl(override: string | undefined): string {
  if (override === undefined || override === "") return OPENAI_DEFAULT_BASE_URL;
  let url: URL;
  try {
    url = new URL(override);
  } catch {
    throw new Error(`${E2E_OPENAI_BASE_URL_ENV} is not a URL; refusing to send the OpenAI key anywhere`);
  }
  if (url.protocol !== "http:" || !STUB_HOSTS.has(url.hostname)) {
    throw new Error(
      `${E2E_OPENAI_BASE_URL_ENV} must be an http: origin on localhost, 127.0.0.1, ::1 or ` +
        `host.docker.internal (got ${url.protocol}//${url.hostname}); it is a local/CI stub seam and is ` +
        `never set in production — refusing to send the OpenAI key there`,
    );
  }
  return url.origin;
}
