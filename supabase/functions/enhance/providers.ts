/**
 * Cloud AI provider seam (change `cloud-ai-provider-seam`).
 *
 * One place that maps a provider id — `cloud_paths.provider` — to how a job is
 * started on it. `/start` resolves the job's provider through {@link PROVIDERS}
 * and runs it through `start-core.ts`; `/cancel` asks the same provider to stop
 * a remote job.
 *
 * Side-effect-free, like `replicate-create.ts`: no env reads at import time, no
 * Sentry, no Supabase client. Everything a provider touches outside itself —
 * `fetch`, `sleep`, env, the callback URL — arrives through {@link ProviderDeps},
 * so `deno test` can drive it with fakes.
 *
 * Three providers are registered, matching the `provider` CHECK on `cloud_paths`:
 * - `replicate` (Bread, async, completes through `/callback`);
 * - `replicate-maxim` (MAXIM "Image Denoising", async, the same Replicate code
 *   with its own version and input; change `maxim-cloud-path`);
 * - `openai` (GPT-Image-2.6 Sunburst, sync, change `gpt-image-26-sunburst-delivery`).
 */
import type { JobErrorCode, PhotoJob } from "@/types";
import { BREAD_VERSION, buildBreadInput } from "../../../src/lib/services/bread.ts";
import { buildMaximInput, MAXIM_VERSION } from "../../../src/lib/services/maxim.ts";
import { classifyStartFailure, type StartFailureCode } from "../../../src/lib/services/replicate-webhook.ts";
import { createPredictionWithBurstRetry, REPLICATE_PREDICTIONS_URL } from "./replicate-create.ts";
import {
  BILLING_LIMIT_ALERT,
  buildEditsForm,
  classifyOpenAiFailure,
  E2E_OPENAI_BASE_URL_ENV,
  estimateUsd,
  failureMessage,
  OPENAI_CALL_TIMEOUT_MS,
  OPENAI_EDITS_PATH,
  type OpenAiUsage,
  MAX_RESPONSE_BYTES,
  openAiDetail,
  openAiError,
  parseEditsResponse,
  pickUsage,
  readImageDimensions,
  requestSize,
  resolveOpenAiBaseUrl,
  type SunburstFailureCode,
  type SunburstSize,
  SUNBURST_RECIPE,
} from "./openai-images.ts";
import { BodyCapExceededError, readBodyCapped } from "./body-cap.ts";
import { keyRedactedJson } from "./redact-json.ts";
import { MAX_ERROR_DETAIL_CHARS, scrubRedactString } from "./sentry-scrub.ts";

/** What a provider's billable call produced. */
export type ProviderStart =
  | { kind: "async"; predictionId: string; modelVersion: string } // completes via /callback
  | { kind: "sync"; bytes: Uint8Array; contentType: string | null; modelVersion: string }; // completed in /start's task

/** Environment-level dependencies, shared by every provider call. */
export interface ProviderDeps {
  fetch: typeof fetch;
  sleep: (ms: number) => Promise<void>;
  env: (name: string) => string | undefined;
  /** This function's public callback URL for one job (async providers only). */
  callbackUrl: (jobId: string) => string;
  warn: (message: string) => void;
  /** A structured, non-warning log line (the Sunburst usage line). */
  log: (message: string) => void;
  /** An owner alert: a Sentry message at level `error`, for a condition that fails every job until a human acts. */
  alert: (message: string) => void;
}

/**
 * `start` also gets the job's source: a signed, provider-fetchable URL, minted
 * by the core before the claim (async providers), and the bytes themselves
 * (sync providers that upload the image in their own request).
 */
export interface ProviderStartDeps extends ProviderDeps {
  sourceUrl: string;
  /** Downloads `job.source_path` with the service role; throws on a storage error. */
  readSource(): Promise<{ bytes: Uint8Array; contentType: string }>;
  /**
   * Re-reads the claimed job: `true` while it is still `processing`. A sync
   * provider asks just before its billable call, so a job canceled during the
   * source download is not sent (impl review phase 3, F3). Throws on a read error.
   */
  stillClaimed(): Promise<boolean>;
}

export interface CloudProvider<P = unknown> {
  /** Matches `cloud_paths.provider`. */
  id: string;
  /** Decides whether `/start` awaits the call (async) or runs it in `EdgeRuntime.waitUntil` (sync). */
  mode: "async" | "sync";
  /**
   * Checks that may fail WITHOUT billing — configuration, the callback URL. The
   * core runs it before the claim, so a failure here releases the job's cap slot
   * (owner decision 2026-12-04). Its result is handed to `start`.
   */
  prepare?(job: PhotoJob, deps: ProviderDeps): Promise<P>;
  /** The billable call. The core runs it only after the claim has set the marker. */
  start(job: PhotoJob, deps: ProviderStartDeps, prepared: P): Promise<ProviderStart>;
  /** The id is passed explicitly: /start's compensation cancels a prediction whose id never reached the row. */
  cancel?(predictionId: string, deps: ProviderDeps): Promise<"canceled" | "no_token">;
}

/**
 * A provider failure that carries the job's `error_code`. Anything else a
 * provider throws is recorded as `start_failed`. The message is diagnostic
 * detail for Sentry and the `/start` answer; the row gets only the code's record
 * sentence (change `cloud-error-message-leak`).
 */
export class ProviderStartError extends Error {
  constructor(
    message: string,
    readonly errorCode: JobErrorCode,
  ) {
    super(message);
    this.name = "ProviderStartError";
  }
}

/**
 * Compile-time proofs that every code a provider can throw is a `JobErrorCode`,
 * so each has a record sentence and page copy.
 */
type IsJobErrorCode<T extends JobErrorCode> = T;
export type SunburstJobErrorCode = IsJobErrorCode<SunburstFailureCode>;
export type ReplicateStartJobErrorCode = IsJobErrorCode<StartFailureCode>;

/**
 * The claimed job left `processing` (canceled, or ended by a watchdog) before the
 * provider sent its billable call, so nothing was sent. Not a failure: the row
 * is already terminal and the core leaves it alone.
 */
export class JobReleasedError extends Error {
  constructor(jobId: string) {
    super(`job ${jobId} is no longer processing; the provider call was not sent`);
    this.name = "JobReleasedError";
  }
}

/** Cap on a Replicate API answer read into memory: a prediction or an error envelope, never an image. */
export const REPLICATE_MAX_RESPONSE_BYTES = 1_000_000;

/**
 * A Replicate error body for the thrown detail (Sentry, `/start`'s answer): read
 * under the cap, scrubbed, bounded. A JSON body has its sensitive keys redacted
 * before it is re-serialized, since the string filters cannot recognise an
 * opaque value by its key (impl review phase 2 of `cloud-error-message-leak`, F4).
 */
async function boundedErrorDetail(res: Response): Promise<string> {
  try {
    const bytes = await readBodyCapped(res, REPLICATE_MAX_RESPONSE_BYTES, "Replicate error", {
      allowMissingBody: true,
    });
    return scrubRedactString(keyRedactedJson(new TextDecoder().decode(bytes))).slice(0, MAX_ERROR_DETAIL_CHARS);
  } catch (err) {
    return err instanceof BodyCapExceededError ? "(error body over the cap, not read)" : "(error body unreadable)";
  }
}

/** Per-attempt budget for Replicate's create and cancel calls; mirrors the /callback output fetch. */
export const REPLICATE_CALL_TIMEOUT_MS = 30_000;

/**
 * Local/CI-only escape hatch, default OFF — **never set it in production.**
 * Without a webhook a prediction cannot report completion, so setting it in prod
 * turns a loud start failure back into the silent stall the guard below exists
 * to prevent. It exists because local dev runs without a public tunnel.
 */
export const ALLOW_WEBHOOKLESS_ENV = "ALLOW_WEBHOOKLESS_PREDICTION";

/**
 * Fail loudly when the callback we would register is not a public HTTPS URL.
 *
 * The failure this replaces was invisible: prod created every prediction
 * webhook-less, Replicate completed them, nothing called back, and the rows sat
 * `processing` with no error anywhere (S-08/S-09 flip-ON; lessons.md).
 */
export function assertHttpsCallback(callbackUrl: string, env: (name: string) => string | undefined): void {
  if (callbackUrl.startsWith("https://")) return;
  if (env(ALLOW_WEBHOOKLESS_ENV) === "true") return;
  throw new Error(
    `enhance/start: refusing to create a prediction with no webhook — the callback URL is not HTTPS ` +
      `(${callbackUrl}). In the hosted Edge runtime the auto-injected SUPABASE_URL is not the public ` +
      `https URL, so EDGE_FUNCTION_URL must be set explicitly to the public function URL. ` +
      `For local dev without a tunnel, set ${ALLOW_WEBHOOKLESS_ENV}=true (never in production).`,
  );
}

interface ReplicatePrepared {
  token: string;
  callbackUrl: string;
}

/** What distinguishes one Replicate model from another; everything else is shared. */
export interface ReplicatePredictionSpec {
  /** Matches `cloud_paths.provider`. */
  id: string;
  /** The pinned model version, sent in the create body and recorded as the job's `model_version`. */
  version: string;
  /** The prediction `input` for one job, from its signed source URL. */
  buildInput(sourceUrl: string, job: PhotoJob): unknown;
}

/**
 * A Replicate prediction provider: an async provider that completes through
 * `/callback`. `prepare`, the create call (webhook, burst retry, bounded error
 * detail, `ProviderStartError` classification) and `cancel` are the same for
 * every Replicate model; only the version and the input differ.
 */
export function replicatePredictionProvider(spec: ReplicatePredictionSpec): CloudProvider<ReplicatePrepared> {
  return {
    id: spec.id,
    mode: "async",

    prepare(job, deps) {
      const token = deps.env("REPLICATE_API_TOKEN");
      if (!token) {
        return Promise.reject(new Error("REPLICATE_API_TOKEN not set"));
      }
      const callbackUrl = deps.callbackUrl(job.id);
      try {
        assertHttpsCallback(callbackUrl, deps.env);
      } catch (err) {
        return Promise.reject(err);
      }
      return Promise.resolve({ token, callbackUrl });
    },

    async start(job, deps, { token, callbackUrl }) {
      const body: Record<string, unknown> = {
        version: spec.version,
        input: spec.buildInput(deps.sourceUrl, job),
      };
      if (callbackUrl.startsWith("https://")) {
        body.webhook = callbackUrl;
        body.webhook_events_filter = ["completed"];
      } else {
        // Only reachable with the opt-in set — prepare() threw otherwise.
        deps.warn(
          `enhance/start: callback URL ${callbackUrl} is not HTTPS and ${ALLOW_WEBHOOKLESS_ENV} is set — ` +
            `creating prediction without a webhook. The job will NOT complete on its own; it stalls until a ` +
            `watchdog times it out. Set EDGE_FUNCTION_URL to a public HTTPS tunnel to receive callbacks.`,
        );
      }

      const res = await createPredictionWithBurstRetry(token, body, {
        timeoutMs: REPLICATE_CALL_TIMEOUT_MS,
        fetchImpl: deps.fetch,
        sleep: deps.sleep,
        warn: deps.warn,
      });
      if (!res.ok) {
        // The body can echo the signed source URL: it is read under a byte cap, its
        // URL queries and tokens are redacted and only a bounded slice is kept
        // (impl review phase 3, F2/F6 siblings).
        const detail = await boundedErrorDetail(res);
        // A Replicate 429 (provider rate limit, distinct from our caps) → provider_rate_limited.
        throw new ProviderStartError(
          `Replicate predictions.create failed (${res.status}): ${detail}`,
          classifyStartFailure(res.status),
        );
      }
      const prediction = JSON.parse(
        new TextDecoder().decode(await readBodyCapped(res, REPLICATE_MAX_RESPONSE_BYTES, "Replicate prediction")),
      ) as { id?: string };
      if (!prediction.id) {
        throw new Error("Replicate response missing prediction id");
      }
      return { kind: "async", predictionId: prediction.id, modelVersion: spec.version };
    },

    async cancel(predictionId, deps) {
      const token = deps.env("REPLICATE_API_TOKEN");
      if (!token) return "no_token";
      const res = await deps.fetch(`${REPLICATE_PREDICTIONS_URL}/${encodeURIComponent(predictionId)}/cancel`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(REPLICATE_CALL_TIMEOUT_MS),
      });
      if (!res.ok) {
        throw new Error(`Replicate predictions.cancel failed (${res.status})`);
      }
      return "canceled";
    },
  };
}

/** Bread on Replicate. */
export const replicateProvider = replicatePredictionProvider({
  id: "replicate",
  version: BREAD_VERSION,
  // S-12: per-job Bread params ride the persisted row; null → the locked defaults.
  buildInput: (sourceUrl, job) =>
    buildBreadInput(sourceUrl, { gamma: job.gamma ?? undefined, strength: job.strength ?? undefined }),
});

/**
 * MAXIM "Image Denoising" on Replicate (change `maxim-cloud-path`). It takes no
 * per-job parameters: the browser applies the gamma to the result, so the
 * job's `gamma` and `strength` are not sent.
 */
export const maximProvider = replicatePredictionProvider({
  id: "replicate-maxim",
  version: MAXIM_VERSION,
  buildInput: (sourceUrl) => buildMaximInput(sourceUrl),
});

interface OpenAiPrepared {
  apiKey: string;
  baseUrl: string;
}

const isAbort = (err: unknown): boolean =>
  err instanceof DOMException ? err.name === "TimeoutError" || err.name === "AbortError" : false;

/**
 * GPT-Image-2.6 Sunburst on OpenAI: a sync provider. One `/v1/images/edits`
 * call per admitted job — no retry in any form (owner decision 2026-12-04) —
 * with the study's recipe, returning the PNG bytes for `complete.ts`.
 *
 * Every message it throws is app-written (`failureMessage`): the core captures it
 * to Sentry as diagnostic detail and writes only the code to the row. OpenAI's
 * own error text goes only to `deps.warn`, the Edge log.
 */
export const openaiProvider: CloudProvider<OpenAiPrepared> = {
  id: "openai",
  mode: "sync",

  prepare(_job, deps) {
    const apiKey = deps.env("OPENAI_API_KEY");
    if (!apiKey) {
      return Promise.reject(new Error("OPENAI_API_KEY not set"));
    }
    try {
      return Promise.resolve({ apiKey, baseUrl: resolveOpenAiBaseUrl(deps.env(E2E_OPENAI_BASE_URL_ENV)) });
    } catch (err) {
      return Promise.reject(err);
    }
  },

  async start(job, deps, { apiKey, baseUrl }) {
    const startedAt = Date.now();
    let size: SunburstSize | null = null;
    let httpStatus: number | null = null;
    let usage: OpenAiUsage | null = null;
    let outcome: "succeeded" | "not_sent" | SunburstFailureCode = "start_failed";
    try {
      // 1. The source and its upright dimensions, from the header only.
      const source = await deps.readSource();
      const dims = readImageDimensions(source.bytes);
      // 2. The size rule. The browser refuses the same photos before admission;
      //    this refusal runs after the claim, so the job counts.
      const sized = requestSize(dims.width, dims.height);
      if ("refused" in sized) {
        throw new ProviderStartError(
          sized.refused === "aspect"
            ? `Sunburst: the photo's aspect ratio is wider than 3:1 (${dims.width}×${dims.height}), which the provider cannot take.`
            : `Sunburst: no request size fits a ${dims.width}×${dims.height} photo.`,
          "start_failed",
        );
      }
      size = sized;

      // 3. A cancel can land while the source downloads: re-read the row just
      //    before the billable call. A failed read sends nothing either — the
      //    job then fails as counted, but no money is spent on a job that may be
      //    gone. A small window between this read and the send remains.
      let claimedStill: boolean;
      try {
        claimedStill = await deps.stillClaimed();
      } catch (err) {
        deps.warn(
          `enhance/start: could not re-read job ${job.id} before the OpenAI call; not sending: ` +
            (err instanceof Error ? err.message : String(err)),
        );
        throw new ProviderStartError(
          "Sunburst: the job could not be re-checked before the call; nothing was sent.",
          "start_failed",
        );
      }
      if (!claimedStill) {
        outcome = "not_sent";
        throw new JobReleasedError(job.id);
      }

      // 4. The one billable call. The 120 s budget starts here, not at /start.
      //    Redirects are refused: the photo goes to the checked origin or nowhere (F1).
      let res: Response;
      let text: string;
      try {
        res = await deps.fetch(`${baseUrl}${OPENAI_EDITS_PATH}`, {
          method: "POST",
          headers: { Authorization: `Bearer ${apiKey}` },
          body: buildEditsForm(source.bytes, source.contentType, size),
          redirect: "error",
          signal: AbortSignal.timeout(OPENAI_CALL_TIMEOUT_MS),
        });
        httpStatus = res.status;
        // The same signal also bounds the body read; the byte cap applies while
        // reading, so an oversized answer is never held whole (F2).
        text = new TextDecoder().decode(
          await readBodyCapped(res, MAX_RESPONSE_BYTES, "OpenAI response", { allowMissingBody: true }),
        );
      } catch (err) {
        if (err instanceof BodyCapExceededError) {
          throw new ProviderStartError(
            `Sunburst: the provider's answer is too large (over ${MAX_RESPONSE_BYTES} bytes).`,
            "start_failed",
          );
        }
        if (isAbort(err)) {
          outcome = "provider_timeout";
          throw new ProviderStartError(failureMessage("provider_timeout", httpStatus, null), "provider_timeout");
        }
        deps.warn(
          `enhance/start: OpenAI call for job ${job.id} failed in transport: ${err instanceof Error ? err.message : String(err)}`,
        );
        throw new ProviderStartError(failureMessage("start_failed", httpStatus, null), "start_failed");
      }
      let body: unknown = null;
      try {
        body = JSON.parse(text);
      } catch {
        // Not JSON: classified by status alone below, or refused by the parser.
      }
      // Usage first: a billable 200 whose image is then refused still logs what
      // OpenAI charged for (F4).
      usage = pickUsage((body as { usage?: unknown } | null)?.usage);

      // 5. A non-2xx answer: a code per Definitions, OpenAI's text to the log only.
      if (!res.ok) {
        const code = classifyOpenAiFailure(res.status, body);
        outcome = code;
        deps.warn(
          `enhance/start: OpenAI images/edits failed for job ${job.id}: ${openAiDetail(res.status, body, text)}`,
        );
        if (code === "provider_billing_limit") deps.alert(BILLING_LIMIT_ALERT);
        throw new ProviderStartError(failureMessage(code, res.status, openAiError(body).code), code);
      }

      // 6. The image, checked before it is stored.
      const parsed = parseEditsResponse(body, size);
      outcome = "succeeded";
      return { kind: "sync", bytes: parsed.bytes, contentType: "image/png", modelVersion: SUNBURST_RECIPE.model };
    } finally {
      // 7. One structured line per call, delivered or not — read beside the OpenAI dashboard.
      deps.log(
        JSON.stringify({
          event: "enhance.sunburst_call",
          jobId: job.id,
          outcome,
          httpStatus,
          size: size ? `${size.width}x${size.height}` : null,
          durationMs: Date.now() - startedAt,
          usage,
          estUsd: estimateUsd(usage),
        }),
      );
    }
  },
  // No `cancel`: a synchronous call cannot be stopped once sent (/cancel says so).
};

/** Every provider the Edge Function can run, keyed by `cloud_paths.provider`. */
export const PROVIDERS: Readonly<Record<string, CloudProvider>> = {
  [replicateProvider.id]: replicateProvider as CloudProvider,
  [maximProvider.id]: maximProvider as CloudProvider,
  [openaiProvider.id]: openaiProvider as CloudProvider,
};

/**
 * Look a provider up by its own key only. A plain index would let a value such
 * as `constructor` or `toString` resolve to a built-in member, skip the
 * unknown-provider failure and crash after the claim, when the job already
 * counts (impl review phase 3, F3).
 */
export function resolveProvider(
  registry: Readonly<Record<string, CloudProvider>>,
  id: string,
): CloudProvider | undefined {
  return Object.hasOwn(registry, id) ? registry[id] : undefined;
}
