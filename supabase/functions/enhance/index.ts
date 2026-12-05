// Supabase Edge Function: `enhance` — S-04 Cloud-AI pipeline.
//
// `/start`: the Database Webhook (pg_net) POSTs here when a `queued` job is
// inserted. The route authenticates the call (DB_WEBHOOK_SECRET bearer), honors
// the CLOUD_PIPELINE_ENABLED cost guard, and hands the job to `start-core.ts`,
// which reads the job's path provider and runs it through the provider registry
// in `providers.ts` (change `cloud-ai-provider-seam`). Bread on Replicate is an
// async provider: it creates a prediction whose webhook calls `/callback`.
// GPT-Image-2.6 Sunburst on OpenAI is a sync provider (change
// `gpt-image-26-sunburst-delivery`): `/start` answers 202 and makes the one
// `/v1/images/edits` call inside `EdgeRuntime.waitUntil`.
// Completion — upload, guarded success, cleanup — lives in `complete.ts`, shared
// by `/callback` and the background task of a sync provider.
//
// verify_jwt = false (supabase/config.toml): neither invoker (the DB webhook
// nor Replicate) carries a Supabase user JWT, so the function authenticates
// calls itself. See context/changes/cloud-ai-realtime-result/plan.md.
//
// Deno import boundary (lesson #4): the job-state transitions and the Bread
// input mapping are the SAME shared modules the Astro app uses, imported by
// relative path. Their type-only imports (`@/types`, `@supabase/supabase-js`)
// resolve via the deno.json import map — ONE implementation of the status
// transitions + the 24h-source-delete retention logic, no app-vs-Deno drift.

// Sentry first (per the Deno SDK guidance: import before other modules).
import * as Sentry from "@sentry/deno";
import { createClient } from "@supabase/supabase-js";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  claimJobForProcessing,
  createSignedReadUrl,
  deleteJobResult,
  getJobById,
  markJobFailed,
  markJobSucceeded,
  recordJobPrediction,
  setObservabilityWarnCapture,
  sweepAbandonedSourcesGlobally,
} from "../../../src/lib/services/photo-job.service.ts";
import type { ReplicatePredictionPayload } from "../../../src/lib/services/replicate-webhook.ts";
import {
  isAllowedOutputUrl,
  isWebhookTimestampFresh,
  mapPredictionToOutcome,
  verifyReplicateSignature,
} from "../../../src/lib/services/replicate-webhook.ts";
// Side-effect-free cores, extracted so they are reachable by `deno test` — this
// module runs Sentry.init + Deno.serve at top level and so cannot itself be
// imported by a test (change `edge-function-test-harness`).
import { type CompleteDeps, completeJobWithResult } from "./complete.ts";
import { type ProviderDeps, PROVIDERS, resolveProvider } from "./providers.ts";
import { MAX_ERROR_DETAIL_CHARS, scrubSentryEvent } from "./sentry-scrub.ts";
import { signSourceWithRetry } from "./source-sign.ts";
import { readJobWithProvider, runStart } from "./start-core.ts";

// Sentry (Edge / Deno runtime). DSN is a Supabase Edge secret
// (`supabase secrets set SENTRY_DSN=…`) — same project as the app, NOT a Worker
// secret. Capture is MANUAL (the two outer catches below): the Deno SDK does no
// auto-instrumentation here. DSN absent → SDK no-ops.
//
// `scrubSentryEvent` MIRRORS `src/lib/observability/sentry-scrub.ts`; it now
// lives in ./sentry-scrub.ts so `deno test` can reach it, and
// sentry-scrub.test.ts asserts OUTPUT PARITY against the app copy — the
// "keep the two in sync" instruction is a gate rather than a comment. It runs
// on BOTH `beforeSend` and `beforeSendTransaction` (light tracing is on at
// 5%), redacting signed Storage URL query/signature, emails, bearer/provider
// tokens, request headers/cookies, `user.ip_address`, and bounding strings to
// MAX_ERROR_DETAIL_CHARS.

Sentry.init({
  dsn: Deno.env.get("SENTRY_DSN"),
  environment: Deno.env.get("SENTRY_ENVIRONMENT") ?? "development",
  sendDefaultPii: false,
  tracesSampleRate: 0.05,
  initialScope: { tags: { runtime: "edge" } },
  beforeSend: (event) => scrubSentryEvent(event),
  beforeSendTransaction: (event) => scrubSentryEvent(event),
});

// Wire the shared job-service swallow sites (bestEffortRemove, the sweeps) to
// capture as Sentry warnings in the Edge runtime too. See the seam in
// photo-job.service.ts; the app wires the same hook with @sentry/cloudflare.
setObservabilityWarnCapture((message) => {
  Sentry.captureMessage(message, "warning");
});

// Source READ URL TTL (S-09). Replicate (Cog) fetches this URL at `predict()`
// start — AFTER the container cold-boots, which can exceed several minutes
// (>300s observed under platform load, well past Phase-0's ~135s). The URL is
// fixed at prediction creation and CANNOT be re-minted, so it must still be
// valid when a cold worker finally fetches it: size it to cover queue + cold
// boot + Replicate's 30-min run window. 3600s (Supabase imposes no practical
// TTL cap). Privacy: the source is deleted on SUCCESS; the failed/abandoned
// source-cleanup gap is pre-existing (24h retention sweep) and tracked by S-08.
// A 300s TTL was the cold-boot reliability gap S-09 closes.
const SOURCE_URL_TTL_SECONDS = 3600;
const PHOTOS_BUCKET = "photos";
// The kickoff-race signing retry (SOURCE_SIGN_* constants + isObjectNotFound)
// lives in ./source-sign.ts, and MAX_ERROR_DETAIL_CHARS — which bounds how much
// Replicate error text we persist, since the body can echo the signed source
// URL — is exported by ./sentry-scrub.ts alongside the scrub that applies it.
// Both moved so `deno test` can reach them; behavior unchanged.
// The Replicate burst-limit backoff (429 retry) and its constants now live in
// ./replicate-create.ts so `deno test` can reach them — see that module's
// header. The Replicate provider that calls it, the HTTPS-callback guard and
// ALLOW_WEBHOOKLESS_PREDICTION (local/CI-only, never in production) live in
// ./providers.ts.
//
// /callback output-download bounds: a slow or oversized response must not hang or
// OOM the function. 30s is generous for a CDN image fetch; 25 MB mirrors the
// photos bucket limit, so a legitimate Bread output always fits.
const OUTPUT_FETCH_TIMEOUT_MS = 30_000;
const MAX_OUTPUT_BYTES = 25 * 1024 * 1024;

function jsonResponse(status: number, body: Record<string, unknown>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

// Length-safe constant-time compare via fixed-length SHA-256 digests — avoids
// leaking the webhook secret through early-exit timing on the bearer check.
// Named `digestEquals` to distinguish it from the char-level constant-time
// compare in replicate-webhook.ts (`charConstantTimeEquals`) — same intent,
// different guarantees, so the two must not be confused at a call site.
async function digestEquals(a: string, b: string): Promise<boolean> {
  const enc = new TextEncoder();
  const [ha, hb] = await Promise.all([
    crypto.subtle.digest("SHA-256", enc.encode(a)),
    crypto.subtle.digest("SHA-256", enc.encode(b)),
  ]);
  const va = new Uint8Array(ha);
  const vb = new Uint8Array(hb);
  let diff = 0;
  for (let i = 0; i < va.length; i++) diff |= va[i] ^ vb[i];
  return diff === 0;
}

// Service-role client built from the auto-injected runtime env. Bypasses RLS —
// this function is the sole writer of `jobs` status transitions (the table has
// no user UPDATE policy).
function buildAdminClient() {
  const url = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !serviceRoleKey) {
    throw new Error("enhance: SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY not injected into the runtime");
  }
  return createClient(url, serviceRoleKey, { auth: { persistSession: false } });
}

// Public base URL of THIS function, used to build the Replicate webhook
// callback. Prefer an explicit override; otherwise derive from the auto-injected
// SUPABASE_URL.
//
// ⚠️ The derived fallback is NOT dependable in the hosted Edge runtime. At
// S-08/S-09 flip-ON the injected SUPABASE_URL was not the public https URL, so
// the derived callback was not https and /start silently dropped the webhook —
// every prod prediction was created webhook-less until EDGE_FUNCTION_URL was set
// explicitly. This comment used to claim the derivation was "correct in prod";
// production proved otherwise then (lessons.md; production-config.md marks
// EDGE_FUNCTION_URL REQUIRED). On 2026-08-31 the derivation WAS observed
// producing a valid https callback with the override absent — why it differs is
// unknown, so treat the fallback as unverified per environment rather than as
// either reliable or broken, keep the override set, and rely on
// assertHttpsCallback (./providers.ts) as the actual invariant.
function enhanceFunctionBaseUrl(): string {
  const override = Deno.env.get("EDGE_FUNCTION_URL");
  if (override) return override.replace(/\/$/, "");
  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  if (!supabaseUrl) {
    throw new Error("enhance: cannot derive callback URL — set EDGE_FUNCTION_URL or SUPABASE_URL");
  }
  return `${supabaseUrl.replace(/\/$/, "")}/functions/v1/enhance`;
}

// Rewrite a signed Storage URL's origin to a publicly reachable host when a
// public tunnel is configured. Locally the injected SUPABASE_URL is an internal
// Docker host (http://kong:8000) that Replicate cannot fetch, so the signed
// source URL must be re-pointed at the same public tunnel used for the callback.
// We reuse EDGE_FUNCTION_URL's origin as that tunnel root (the storage and
// function paths ride the same tunnel rooted at the API port), avoiding a second
// env var — and the `SUPABASE_*` prefix, which Edge Functions reserve. The
// signed token is bound to the object PATH (not the host), so swapping the
// origin is safe. In prod EDGE_FUNCTION_URL IS set (to the public function URL),
// so the rewrite runs but is an identity: its origin already equals the signed
// URL's. This comment previously claimed the secret was unset in prod, which
// contradicted the block above and was wrong once it was set — see
// production-config.md § Edge Function secrets, where it was found missing on
// 2026-08-31 and re-set.
function toPublicStorageUrl(signedUrl: string): string {
  const fnUrl = Deno.env.get("EDGE_FUNCTION_URL");
  if (!fnUrl) return signedUrl;
  // Rebuild from origin + path + query. Do NOT mutate `target.host`/`.protocol`
  // piecemeal: the WHATWG `host` setter leaves a pre-existing port in place when
  // the new host carries none, so an internal `kong:8000` origin would yield
  // `<tunnel>:8000` — unreachable (ngrok serves 443). origin already encodes
  // protocol + host + correct port.
  const publicOrigin = new URL(fnUrl).origin;
  const target = new URL(signedUrl);
  return `${publicOrigin}${target.pathname}${target.search}`;
}

// `EdgeRuntime.waitUntil` keeps the instance alive for a sync provider's
// background task after `/start` has answered 202. The global exists only in the
// Supabase edge runtime; it is reached through `globalThis` so `deno check` and
// `deno test` need no ambient declaration.
type EdgeRuntimeGlobal = { waitUntil?: (task: Promise<unknown>) => unknown };
function waitUntil(task: Promise<unknown>): void {
  const runtime = (globalThis as { EdgeRuntime?: EdgeRuntimeGlobal }).EdgeRuntime;
  if (runtime?.waitUntil) {
    runtime.waitUntil(task);
    return;
  }
  // Outside the edge runtime nothing keeps the instance alive after the
  // response: the task may be cut short and the job left `processing` until a
  // watchdog ends it. Say so instead of degrading silently.
  const msg = "enhance/start: EdgeRuntime.waitUntil is unavailable; the background task may be cut short";
  console.warn(msg);
  Sentry.captureMessage(msg, "warning");
}

function providerDeps(): ProviderDeps {
  return {
    fetch: (input, init) => fetch(input, init),
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    env: (name) => Deno.env.get(name),
    callbackUrl: (jobId) => `${enhanceFunctionBaseUrl()}/callback?jobId=${encodeURIComponent(jobId)}`,
    warn: (message) => console.warn(message),
    log: (message) => console.log(message),
    // A condition that fails every job until a human acts (an OpenAI spend or
    // billing limit). Level `error`, so it is not lost among warnings; the
    // core flushes Sentry before its task ends.
    alert: (message) => {
      console.error(message);
      Sentry.captureMessage(message, { level: "error", tags: { route: "enhance.start", alert: "provider_limit" } });
    },
  };
}

// The source bytes for a provider that uploads the image itself (Sunburst),
// downloaded with the service role by its bucket-relative key.
async function downloadSource(
  admin: SupabaseClient,
  sourcePath: string,
): Promise<{ bytes: Uint8Array; contentType: string }> {
  const { data, error } = await admin.storage.from(PHOTOS_BUCKET).download(sourcePath);
  if (error || !data) {
    throw new Error(`failed to download source ${sourcePath}: ${error?.message ?? "no data"}`);
  }
  return { bytes: new Uint8Array(await data.arrayBuffer()), contentType: data.type || "image/jpeg" };
}

function completeDeps(admin: SupabaseClient): CompleteDeps {
  return {
    upload: async (key, bytes, contentType) => {
      const { error } = await admin.storage.from(PHOTOS_BUCKET).upload(key, bytes, { contentType, upsert: false });
      if (error) throw new Error(`failed to upload result to ${key}: ${error.message}`);
    },
    markSucceeded: (cmd) => markJobSucceeded(admin, cmd),
    readJob: (jobId) => getJobById(admin, jobId),
    deleteResult: (key) => deleteJobResult(admin, key),
    report: (message, extra) => {
      console.warn(message);
      Sentry.captureMessage(message, { level: "warning", extra });
    },
  };
}

// isObjectNotFound + the retry loop live in ./source-sign.ts so `deno test`
// can reach them; the signing call itself is bound here and passed in.

async function handleStart(req: Request): Promise<Response> {
  // 1. Authenticate the DB-webhook call (shared bearer; no Supabase JWT).
  const expectedSecret = Deno.env.get("DB_WEBHOOK_SECRET");
  if (!expectedSecret) {
    return jsonResponse(500, { error: { code: "internal_error", message: "DB_WEBHOOK_SECRET not set" } });
  }
  const authHeader = req.headers.get("Authorization") ?? "";
  if (!(await digestEquals(authHeader, `Bearer ${expectedSecret}`))) {
    return jsonResponse(401, { error: { code: "unauthorized", message: "invalid webhook bearer" } });
  }

  // 2. Parse the job id from the webhook body.
  let jobId: string | undefined;
  try {
    const body = (await req.json()) as { jobId?: unknown };
    if (typeof body.jobId === "string") jobId = body.jobId;
  } catch {
    // malformed body → handled by the missing-jobId guard below
  }
  if (!jobId) {
    return jsonResponse(400, { error: { code: "invalid_body", message: "missing jobId" } });
  }

  // 3. Cost guard — pipeline OFF in prod until S-05. No-op (job stays queued).
  if (Deno.env.get("CLOUD_PIPELINE_ENABLED") !== "true") {
    return jsonResponse(200, { skipped: "cloud_pipeline_disabled" });
  }

  const admin = buildAdminClient();
  const { status, body } = await runStart(jobId, {
    readJob: (id, signal) => readJobWithProvider(admin, id, signal),
    registry: PROVIDERS,
    providerDeps: providerDeps(),
    // Replicate fetches the source itself, so it needs a signed URL.
    // signSourceWithRetry absorbs the kickoff race (the upload may still be in
    // flight when a warm /start runs). Locally the signed URL carries the
    // internal `kong` host; toPublicStorageUrl re-points it at the tunnel.
    signSource: async (job) =>
      toPublicStorageUrl(
        await signSourceWithRetry(() => createSignedReadUrl(admin, job.source_path, SOURCE_URL_TTL_SECONDS)),
      ),
    // A sync provider uploads the bytes itself; signing above still runs first,
    // because it is the upload-race check.
    readSource: (job) => downloadSource(admin, job.source_path),
    claim: (id) => claimJobForProcessing(admin, id),
    recordPrediction: (cmd) => recordJobPrediction(admin, cmd),
    markFailed: (cmd) => markJobFailed(admin, cmd),
    complete: (job, input) => completeJobWithResult(completeDeps(admin), job, input),
    waitUntil,
    // jobId is a UUID (not PII).
    captureException: (err, { operation, jobId: id }) =>
      Sentry.captureException(err, { tags: { route: "enhance.start", operation }, extra: { jobId: id } }),
    captureMessage: (message, { jobId: id }) => {
      console.warn(message);
      Sentry.captureMessage(message, { level: "warning", tags: { route: "enhance.start" }, extra: { jobId: id } });
    },
    // The isolate can be frozen right after the response, dropping the async
    // transport send — so the core awaits delivery before answering.
    flush: async () => {
      await Sentry.flush(2000);
    },
  });
  return jsonResponse(status, body);
}

// Download a response body into memory bounded by `maxBytes`, to bound PEAK
// memory (not just the stored object). A present Content-Length is pre-checked so
// an oversized response is rejected before reading; then the body stream is read
// chunk-by-chunk and aborted the moment the running total exceeds the cap, so a
// missing or lying header is still bounded. (A plain `arrayBuffer()` would buffer
// the whole body first, defeating the cap.)
async function readBodyCapped(res: Response, maxBytes: number): Promise<Uint8Array> {
  const declared = res.headers.get("content-length");
  if (declared) {
    const len = Number(declared);
    if (Number.isFinite(len) && len > maxBytes) {
      throw new Error(`Replicate output exceeds ${maxBytes}-byte cap (Content-Length ${len})`);
    }
  }
  const reader = res.body?.getReader();
  if (!reader) {
    throw new Error("Replicate output response had no readable body");
  }
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    // Check BEFORE accumulating so the bound is strict — never hold more than
    // maxBytes resident (the over-cap chunk is neither counted nor retained).
    if (total + value.byteLength > maxBytes) {
      await reader.cancel();
      throw new Error(`Replicate output exceeds ${maxBytes}-byte cap`);
    }
    total += value.byteLength;
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

async function handleCallback(req: Request): Promise<Response> {
  // 1. Read the RAW body before parsing — the signature is over the exact bytes
  //    Replicate sent; re-serializing parsed JSON would break verification. Wrap
  //    the read so a mid-body client abort returns a controlled 400 instead of
  //    throwing out of the handler unhandled (no JSON envelope, no row update).
  let rawBody: string;
  try {
    rawBody = await req.text();
  } catch {
    return jsonResponse(400, { error: { code: "invalid_body", message: "failed to read request body" } });
  }

  // 2. Verify the Replicate (svix) webhook signature. Invalid → 401, no mutation.
  const signingSecret = Deno.env.get("REPLICATE_WEBHOOK_SIGNING_SECRET");
  if (!signingSecret) {
    return jsonResponse(500, {
      error: { code: "internal_error", message: "REPLICATE_WEBHOOK_SIGNING_SECRET not set" },
    });
  }
  const signatureValid = await verifyReplicateSignature({
    webhookId: req.headers.get("webhook-id") ?? "",
    webhookTimestamp: req.headers.get("webhook-timestamp") ?? "",
    webhookSignature: req.headers.get("webhook-signature") ?? "",
    body: rawBody,
    signingSecret,
  });
  if (!signatureValid) {
    return jsonResponse(401, { error: { code: "unauthorized", message: "invalid webhook signature" } });
  }
  // Replay guard: a valid signature over a stale timestamp is a replay (the
  // timestamp is part of the signed content). Reject with the same uniform 401;
  // log the distinct reason so the gate that failed is visible.
  if (!isWebhookTimestampFresh(req.headers.get("webhook-timestamp") ?? "")) {
    const msg = "enhance/callback: rejecting webhook outside the freshness window (replay guard)";
    console.warn(msg);
    Sentry.captureMessage(msg, "warning");
    await Sentry.flush(2000);
    return jsonResponse(401, { error: { code: "unauthorized", message: "stale webhook timestamp" } });
  }

  // 3. Resolve the job: `jobId` comes from the callback query string (set by
  //    /start); the payload's prediction id is cross-checked below.
  const jobId = new URL(req.url).searchParams.get("jobId");
  if (!jobId) {
    return jsonResponse(400, { error: { code: "invalid_body", message: "missing jobId" } });
  }

  let payload: ReplicatePredictionPayload;
  try {
    payload = JSON.parse(rawBody) as ReplicatePredictionPayload;
  } catch {
    return jsonResponse(400, { error: { code: "invalid_body", message: "malformed JSON" } });
  }

  const admin = buildAdminClient();

  try {
    const job = await getJobById(admin, jobId);
    // Past signature verification, always 200 so Replicate stops retrying a
    // request we've already (idempotently) decided not to act on.
    if (!job) {
      return jsonResponse(200, { ignored: "job_not_found" });
    }
    if (job.status === "succeeded" || job.status === "failed") {
      return jsonResponse(200, { ignored: "already_terminal" });
    }
    if (job.status === "processing" && !job.replicate_prediction_id) {
      return jsonResponse(409, {
        error: { code: "prediction_id_pending", message: "prediction id is still being recorded" },
      });
    }
    // Integrity cross-check (fail-closed): the payload's prediction id must be
    // PRESENT and equal the id /start stored on the row. A mismatch is a
    // stale/replayed completion for a different prediction; a missing payload id
    // — or a row with no stored prediction id (which /start always sets on a
    // `processing` job) — is anomalous, so refuse to mutate rather than trust an
    // unverifiable completion. (Defense-in-depth behind the HMAC gate.)
    if (!payload.id || !job.replicate_prediction_id || payload.id !== job.replicate_prediction_id) {
      const msg =
        `enhance/callback: prediction-id cross-check failed ` +
        `(payload=${payload.id ?? "none"}, stored=${job.replicate_prediction_id ?? "none"}) — ignoring`;
      console.warn(msg);
      Sentry.captureMessage(msg, "warning");
      await Sentry.flush(2000);
      return jsonResponse(200, { ignored: "prediction_id_mismatch" });
    }
    const outcome = mapPredictionToOutcome(payload);
    if (outcome.kind === "ignore") {
      return jsonResponse(200, { ignored: `status_${payload.status ?? "unknown"}` });
    }
    if (outcome.kind === "failed") {
      await markJobFailed(admin, { jobId, errorCode: "replicate_failed", errorMessage: outcome.errorMessage });
      return jsonResponse(200, { jobId, status: "failed" });
    }

    // SSRF guard: only fetch Replicate's real output CDN. A payload that passed
    // signature verification could still carry an attacker-influenced output URL;
    // reject anything that isn't https `*.replicate.delivery` BEFORE the fetch.
    //
    // E2E test seam (default-OFF): E2E_ALLOWED_OUTPUT_ORIGIN lets a stubbed
    // pipeline serve the "model output" from a local fixture server the function
    // can reach (e.g. http://host.docker.internal:8787). Unset in prod, so the
    // gate is byte-identical to the replicate.delivery-only allowlist. Read here
    // (Deno-side) and passed in, keeping replicate-webhook.ts pure/Vitest-testable.
    const extraAllowedOrigin = Deno.env.get("E2E_ALLOWED_OUTPUT_ORIGIN") ?? undefined;
    if (!isAllowedOutputUrl(outcome.outputUrl, extraAllowedOrigin)) {
      throw new Error(`refusing to fetch output from a disallowed host: ${outcome.outputUrl}`);
    }

    // Success: download Bread's output and store it as the result object. The
    // AbortSignal.timeout bounds the WHOLE download — connection, headers, AND the
    // streamed body read (an abort errors the in-flight reader.read()), so a slow
    // trickle can't outlive the 30s budget; readBodyCapped independently caps size
    // at 25 MB so a missing/lying Content-Length can't OOM the function.
    const outputRes = await fetch(outcome.outputUrl, { signal: AbortSignal.timeout(OUTPUT_FETCH_TIMEOUT_MS) });
    if (!outputRes.ok) {
      throw new Error(`failed to fetch Replicate output (${outputRes.status})`);
    }
    const contentType = outputRes.headers.get("content-type");
    const bytes = await readBodyCapped(outputRes, MAX_OUTPUT_BYTES);
    // Shared completion (./complete.ts): upload under a per-attempt key, flip
    // terminal through the guarded markJobSucceeded (which deletes the source —
    // 24h retention), and delete only this attempt's own object when the row was
    // already terminal. On `indeterminate` the helper keeps the object and
    // reports its key: a write that threw may still commit, so nothing here may
    // delete it or fail the row.
    const completion = await completeJobWithResult(completeDeps(admin), job, {
      bytes,
      contentType,
      sourceUrlForExt: outcome.outputUrl,
      replicatePredictionId: payload.id,
    });
    if (completion.outcome === "row_already_terminal") {
      return jsonResponse(200, { jobId, status: "ignored", reason: "row_already_terminal" });
    }
    if (completion.outcome === "indeterminate") {
      // 200 so Replicate does not redeliver: a retry would upload a second copy
      // while the first write may still commit.
      return jsonResponse(200, { jobId, status: "indeterminate" });
    }
    return jsonResponse(200, { jobId, status: "succeeded", resultPath: completion.resultPath });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    // Surface the callback-path failure to Sentry first (captured even if the
    // markJobFailed below throws). jobId is a UUID (not PII). flush before
    // returning: the edge isolate can be frozen right after the response, dropping
    // the async transport send.
    Sentry.captureException(err, { tags: { route: "enhance.callback" }, extra: { jobId } });
    await Sentry.flush(2000);
    // No result cleanup here (review F3/F11): an upload error left no object, and
    // every later outcome — including an uncertain success write — is decided by
    // completeJobWithResult, which never deletes a result that may have won. The
    // source is handled by the guarded markJobFailed below.
    // Record the failure on the row (the client's source of truth), then still
    // 200 so Replicate stops retrying a deterministic processing error (e.g. a
    // dead output URL). Best-effort: a failed markJobFailed is swallowed.
    try {
      await markJobFailed(admin, {
        jobId,
        errorCode: "callback_failed",
        errorMessage: message.slice(0, MAX_ERROR_DETAIL_CHARS),
      });
    } catch {
      // swallow — the row may be unreachable; the 200 below still acks Replicate
    }
    return jsonResponse(200, { jobId, status: "failed", error: { code: "callback_failed", message } });
  }
}

// Scheduled retention reaper (Risk #5). Invoked by the pg_cron tick with the same
// shared DB-webhook bearer as /start; runs the owner-agnostic source sweep under
// the service role and returns only a count (never the swept paths). Best-effort:
// the service fn never throws, so a partial fault still acks with what it managed.
// Deliberately NOT gated on CLOUD_PIPELINE_ENABLED (unlike /start): retention is a
// privacy/cost obligation that must run even when the pipeline is paused or the
// cap kill-switch is on — lingering sources still need reaping. Do not add the gate.
async function handleReap(req: Request): Promise<Response> {
  const expectedSecret = Deno.env.get("DB_WEBHOOK_SECRET");
  if (!expectedSecret) {
    return jsonResponse(500, { error: { code: "internal_error", message: "DB_WEBHOOK_SECRET not set" } });
  }
  const authHeader = req.headers.get("Authorization") ?? "";
  if (!(await digestEquals(authHeader, `Bearer ${expectedSecret}`))) {
    return jsonResponse(401, { error: { code: "unauthorized", message: "invalid webhook bearer" } });
  }

  const admin = buildAdminClient();
  const { flipped, deleted } = await sweepAbandonedSourcesGlobally(admin);
  return jsonResponse(200, { swept: flipped + deleted });
}

// User-initiated hard-cancel (change `cloud-job-cancel`). The Astro cancel route
// has already flipped the job terminal + deleted its source under the service
// role; this route stops the paid provider compute — the token lives ONLY here.
// Authenticated with the same shared DB-webhook bearer as /start + /reap (the
// Worker is the trusted internal caller; it enforced ownership before proxying).
// The job's path provider decides how (change `cloud-ai-provider-seam`), and
// every outcome is best-effort, a 200 — the row is already terminal regardless:
// a provider without `cancel` (sync: no remote job), a null prediction id (job
// canceled while still `queued`) or a missing token → `{canceled:false}`.
// Deliberately NOT gated on CLOUD_PIPELINE_ENABLED (like /reap): a cancel must
// work even when the pipeline is paused.
async function handleCancel(req: Request): Promise<Response> {
  const expectedSecret = Deno.env.get("DB_WEBHOOK_SECRET");
  if (!expectedSecret) {
    return jsonResponse(500, { error: { code: "internal_error", message: "DB_WEBHOOK_SECRET not set" } });
  }
  const authHeader = req.headers.get("Authorization") ?? "";
  if (!(await digestEquals(authHeader, `Bearer ${expectedSecret}`))) {
    return jsonResponse(401, { error: { code: "unauthorized", message: "invalid webhook bearer" } });
  }

  let jobId: string;
  try {
    const body = (await req.json()) as { jobId?: unknown };
    if (typeof body.jobId !== "string" || body.jobId.length === 0) {
      return jsonResponse(400, { error: { code: "invalid_body", message: "expected a jobId" } });
    }
    jobId = body.jobId;
  } catch {
    return jsonResponse(400, { error: { code: "invalid_body", message: "body must be valid JSON" } });
  }

  const admin = buildAdminClient();
  // Not time-critical, so the read gets a generous deadline rather than /start's 1.5 s.
  let found: Awaited<ReturnType<typeof readJobWithProvider>>;
  try {
    found = await readJobWithProvider(admin, jobId, AbortSignal.timeout(OUTPUT_FETCH_TIMEOUT_MS));
  } catch (err) {
    // Best-effort like every other branch here, but never silent: without the
    // row there is no prediction id, so the remote job cannot be stopped
    // (full impl review F1).
    const message = err instanceof Error ? err.message : String(err);
    console.warn(
      `enhance/cancel: could not read job ${jobId} (${message}) — any running prediction was NOT stopped ` +
        `and keeps billing until it finishes`,
    );
    Sentry.captureException(err, {
      tags: { route: "enhance.cancel", operation: "job.lookup" },
      extra: { jobId },
    });
    await Sentry.flush(2000);
    return jsonResponse(200, { canceled: false });
  }
  if (!found) {
    return jsonResponse(200, { canceled: false });
  }
  const provider = resolveProvider(PROVIDERS, found.provider);
  if (!provider) {
    console.warn(
      `enhance/cancel: job ${jobId} runs on provider '${found.provider}', which is not in this function's ` +
        `registry; nothing canceled provider-side`,
    );
    return jsonResponse(200, { canceled: false });
  }
  if (!provider.cancel) {
    // A sync provider (Sunburst): the one call cannot be stopped once sent. Its
    // result is discarded, because the guarded success write finds the row
    // already terminal, and the call is billed if it was sent.
    console.warn(
      `enhance/cancel: job ${jobId} runs on provider '${found.provider}', a synchronous call that cannot be ` +
        `stopped: if it was already sent it still completes and is billed, and its result will be discarded`,
    );
    return jsonResponse(200, { canceled: false });
  }
  const predictionId = found.job.replicate_prediction_id;
  if (!predictionId) {
    // Canceled before /start created a prediction (still `queued`), or already
    // cleaned — nothing to cancel provider-side.
    return jsonResponse(200, { canceled: false });
  }

  // Best-effort: a provider error still returns 200 (the row is terminal anyway),
  // but it is logged and sent to Sentry, because the remote job keeps billing.
  try {
    const result = await provider.cancel(predictionId, providerDeps());
    if (result === "no_token") {
      console.warn(
        `enhance/cancel: no provider token configured — prediction ${predictionId} of job ${jobId} was NOT ` +
          `stopped and keeps billing until it finishes`,
      );
      return jsonResponse(200, { canceled: false });
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.warn(`enhance/cancel: failed to cancel prediction ${predictionId}: ${message}`);
    Sentry.captureException(err, {
      tags: { route: "enhance.cancel", operation: "prediction.cancel" },
      extra: { predictionId, jobId },
    });
    await Sentry.flush(2000);
  }
  return jsonResponse(200, { canceled: true });
}

Deno.serve(async (req) => {
  const { pathname } = new URL(req.url);

  // The function is invoked at /functions/v1/enhance; routes are sub-paths the
  // function dispatches on (verify_jwt = false, so no platform JWT gate).
  if (req.method === "POST" && pathname.endsWith("/start")) {
    return await handleStart(req);
  }
  if (req.method === "POST" && pathname.endsWith("/callback")) {
    return await handleCallback(req);
  }
  if (req.method === "POST" && pathname.endsWith("/reap")) {
    return await handleReap(req);
  }
  if (req.method === "POST" && pathname.endsWith("/cancel")) {
    return await handleCancel(req);
  }

  return jsonResponse(404, { error: { code: "not_found", message: "unknown route" } });
});
