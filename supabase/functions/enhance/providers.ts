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
 * Today only `replicate` (Bread) is registered; the `provider` CHECK on
 * `cloud_paths` allows nothing else. GPT-Image-2.6 Sunburst is the next change
 * and plugs in here as a `sync` provider.
 */
import type { PhotoJob } from "@/types";
import { BREAD_VERSION, buildBreadInput } from "../../../src/lib/services/bread.ts";
import { classifyStartFailure } from "../../../src/lib/services/replicate-webhook.ts";
import { createPredictionWithBurstRetry, REPLICATE_PREDICTIONS_URL } from "./replicate-create.ts";
import { MAX_ERROR_DETAIL_CHARS } from "./sentry-scrub.ts";

/** What a provider's billable call produced. */
export type ProviderStart =
  | { kind: "async"; predictionId: string; modelVersion: string } // completes via /callback
  | { kind: "sync"; bytes: Uint8Array; contentType: string | null }; // modelVersion left to the delivery change

/** Environment-level dependencies, shared by every provider call. */
export interface ProviderDeps {
  fetch: typeof fetch;
  sleep: (ms: number) => Promise<void>;
  env: (name: string) => string | undefined;
  /** This function's public callback URL for one job (async providers only). */
  callbackUrl: (jobId: string) => string;
  warn: (message: string) => void;
}

/** `start` also gets the job's signed, provider-fetchable source URL, minted by the core before the claim. */
export interface ProviderStartDeps extends ProviderDeps {
  sourceUrl: string;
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
 * provider throws is recorded as `start_failed`.
 */
export class ProviderStartError extends Error {
  constructor(
    message: string,
    readonly errorCode: string,
  ) {
    super(message);
    this.name = "ProviderStartError";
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

/** Bread on Replicate: an async provider that completes through `/callback`. */
export const replicateProvider: CloudProvider<ReplicatePrepared> = {
  id: "replicate",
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
      version: BREAD_VERSION,
      // S-12: per-job Bread params ride the persisted row; null → the locked defaults.
      input: buildBreadInput(deps.sourceUrl, { gamma: job.gamma ?? undefined, strength: job.strength ?? undefined }),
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
      // The body can echo the signed source URL, so only a bounded slice is kept.
      const detail = (await res.text()).slice(0, MAX_ERROR_DETAIL_CHARS);
      // A Replicate 429 (provider rate limit, distinct from our caps) → provider_rate_limited.
      throw new ProviderStartError(
        `Replicate predictions.create failed (${res.status}): ${detail}`,
        classifyStartFailure(res.status),
      );
    }
    const prediction = (await res.json()) as { id?: string };
    if (!prediction.id) {
      throw new Error("Replicate response missing prediction id");
    }
    return { kind: "async", predictionId: prediction.id, modelVersion: BREAD_VERSION };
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

/** Every provider the Edge Function can run, keyed by `cloud_paths.provider`. */
export const PROVIDERS: Readonly<Record<string, CloudProvider>> = {
  [replicateProvider.id]: replicateProvider as CloudProvider,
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
