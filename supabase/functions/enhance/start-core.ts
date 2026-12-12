/**
 * The body of `/start`, with every side effect injected (change
 * `cloud-ai-provider-seam`). `index.ts` cannot be imported by a test — it runs
 * `Sentry.init()` and `Deno.serve()` at top level — so the route is wiring and
 * this module is what `deno test` drives.
 *
 * Order, and why it matters:
 *
 * 1. ONE bounded read of the job and its path's provider (review F8: the
 *    trigger sends only `{jobId}`, so the mode cannot be known without it). It
 *    is aborted at {@link LOOKUP_TIMEOUT_MS} so `/start` answers inside the
 *    ~2 s pg_net trigger target (re-review 2, F16).
 * 2. Skip a job that is not `queued`; resolve the provider (unknown → fail).
 * 3. Pre-claim work — the provider's `prepare`, then source signing. Any
 *    failure here uses the QUEUED-only failure write, so the slot is released
 *    and a peer's claimed row is never touched (review F12).
 * 4. The claim, which sets `provider_called_at` in the same UPDATE. From here
 *    the job counts against the caps whatever happens next.
 * 5. The provider's billable call, then recording (async) or completion
 *    (sync). Failures here use the PROCESSING-only failure write.
 *
 * An async provider runs 3–5 before the response (today's Replicate flow,
 * answered 200). A sync provider runs them inside `waitUntil` after a 202:
 * source signing alone can retry for ~3.75 s, so nothing slow may run before
 * the response (review F1).
 *
 * Every failure is captured to Sentry with its detail, and the failure write
 * carries the code only: the row gets the code's fixed record sentence, never a
 * thrown message (change `cloud-error-message-leak`). The HTTP answer keeps its
 * diagnostic `message`; its callers are pg_net and the E2E spec, not a browser.
 */
import type { MarkJobFailedCommand, PhotoJob, RecordJobPredictionCommand } from "@/types";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { CompletionInput, CompletionResult } from "./complete.ts";
import type { CloudProvider, ProviderDeps, ProviderStart } from "./providers.ts";
import { JobReleasedError, ProviderStartError, resolveProvider } from "./providers.ts";

/** Abort deadline of the bounded job + provider read: headroom inside the 2 s trigger target. */
export const LOOKUP_TIMEOUT_MS = 1500;

/** The job row plus its path's provider, as the bounded read returns it. */
export interface JobWithProvider {
  job: PhotoJob;
  provider: string;
}

export interface StartResponse {
  status: number;
  body: Record<string, unknown>;
}

export interface StartCoreDeps {
  /** The bounded read. Must honour `signal`; the core also stops waiting when it fires. */
  readJob(jobId: string, signal: AbortSignal): Promise<JobWithProvider | null>;
  /** Injected in tests; production uses `AbortSignal.timeout`. */
  timeoutSignal?: (ms: number) => AbortSignal;
  registry: Readonly<Record<string, CloudProvider>>;
  providerDeps: ProviderDeps;
  /** Sign the job's source for the provider (retrying the upload race); throws when it cannot. */
  signSource(job: PhotoJob): Promise<string>;
  /**
   * Download the job's source bytes (service role). Handed to the provider as
   * `readSource`, so only a provider that uploads the image itself pays for it.
   */
  readSource(job: PhotoJob): Promise<{ bytes: Uint8Array; contentType: string }>;
  /** `true` while the job is still `processing`; handed to the provider as `stillClaimed`. Throws on a read error. */
  isProcessing(jobId: string): Promise<boolean>;
  claim(jobId: string): Promise<PhotoJob | null>;
  recordPrediction(cmd: RecordJobPredictionCommand): Promise<boolean>;
  markFailed(cmd: MarkJobFailedCommand): Promise<boolean>;
  complete(job: PhotoJob, input: CompletionInput): Promise<CompletionResult>;
  /** `EdgeRuntime.waitUntil`: keeps the instance alive for a sync provider's task. */
  waitUntil(task: Promise<unknown>): void;
  captureException(err: unknown, context: { operation: string; jobId: string }): void;
  captureMessage(message: string, context: { jobId: string }): void;
  flush(): Promise<void>;
}

const errorMessage = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/**
 * Await `promise`, but reject as soon as `signal` aborts — a reader that ignores
 * the signal still cannot hold the response past the deadline.
 */
function raceAbort<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(new Error("aborted before the read started"));
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(new Error(`timed out after ${LOOKUP_TIMEOUT_MS} ms`));
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (err: unknown) => {
        signal.removeEventListener("abort", onAbort);
        reject(err instanceof Error ? err : new Error(String(err)));
      },
    );
  });
}

/**
 * Best-effort failure write of a code only; a throw is captured, never
 * propagated. Callers capture the failure's detail before calling it.
 */
async function writeFailure(deps: StartCoreDeps, cmd: MarkJobFailedCommand): Promise<void> {
  try {
    await deps.markFailed(cmd);
  } catch (err) {
    deps.captureException(err, { operation: "job.mark_failed", jobId: cmd.jobId });
  }
}

/**
 * The failure write and the Sentry flush for an answer that must not wait on
 * them, kept alive by `waitUntil`. Never rejects.
 */
function failInBackground(deps: StartCoreDeps, cmd: MarkJobFailedCommand): void {
  deps.waitUntil(
    writeFailure(deps, cmd)
      .then(() => deps.flush())
      .catch((err: unknown) => deps.captureException(err, { operation: "sentry.flush", jobId: cmd.jobId })),
  );
}

/** Run `/start` for one job id that already passed auth, body parsing and the pipeline flag. */
export async function runStart(jobId: string, deps: StartCoreDeps): Promise<StartResponse> {
  // 1. The one bounded read. Nothing is claimed if it fails.
  let found: JobWithProvider | null;
  try {
    const signal = (deps.timeoutSignal ?? ((ms: number) => AbortSignal.timeout(ms)))(LOOKUP_TIMEOUT_MS);
    found = await raceAbort(deps.readJob(jobId, signal), signal);
  } catch (err) {
    const message = `job lookup failed: ${errorMessage(err)}`;
    deps.captureException(err, { operation: "job.lookup", jobId });
    // No marker is set, so this releases the reservation. If the write fails
    // too, the row stays `queued` and the client's queued watchdog ends it.
    // The write and the flush run after the answer, so the 503 still lands
    // inside the trigger window when the database is slow (impl review phase 3, F2).
    failInBackground(deps, { jobId, errorCode: "start_failed", fromStatus: "queued" });
    return { status: 503, body: { error: { code: "lookup_unavailable", message } } };
  }
  if (!found) {
    return { status: 404, body: { error: { code: "not_found", message: `job ${jobId} not found` } } };
  }
  const { job } = found;
  if (job.status !== "queued") {
    return { status: 200, body: { skipped: "already_claimed_or_terminal" } };
  }

  // 2. Resolve the provider. An unknown one is a configuration fault, never skipped silently.
  const provider = resolveProvider(deps.registry, found.provider);
  if (!provider) {
    const message = `unknown Cloud AI provider '${found.provider}' for path '${job.path_id}'`;
    deps.captureMessage(`enhance/start: ${message}`, { jobId });
    failInBackground(deps, { jobId, errorCode: "start_failed", fromStatus: "queued" });
    return { status: 500, body: { error: { code: "start_failed", message } } };
  }

  if (provider.mode === "sync") {
    // The task never rejects: runPipeline catches everything. The extra catch
    // guards against a fault in that handling itself.
    deps.waitUntil(
      runPipeline(job, provider, deps).catch((err: unknown) => {
        deps.captureException(err, { operation: "start.background", jobId });
        return deps.flush();
      }),
    );
    return { status: 202, body: { jobId, status: "accepted" } };
  }
  return await runPipeline(job, provider, deps);
}

/** Steps 3–5. Catches every error; the result is the HTTP answer for an async provider. */
async function runPipeline(job: PhotoJob, provider: CloudProvider, deps: StartCoreDeps): Promise<StartResponse> {
  const jobId = job.id;
  let claimed = false;
  let unattached: string | null = null;
  try {
    // 3. Pre-claim: may fail without billing.
    const prepared = provider.prepare ? await provider.prepare(job, deps.providerDeps) : undefined;
    const sourceUrl = await deps.signSource(job);

    // 4. The claim sets the marker; a lost race means a peer owns this job.
    const claimedJob = await deps.claim(jobId);
    if (!claimedJob) {
      return { status: 200, body: { skipped: "already_claimed_or_terminal" } };
    }
    claimed = true;

    // 5. The billable call.
    const started: ProviderStart = await provider.start(
      claimedJob,
      {
        ...deps.providerDeps,
        sourceUrl,
        readSource: () => deps.readSource(claimedJob),
        stillClaimed: () => deps.isProcessing(jobId),
      },
      prepared,
    );

    if (started.kind === "async") {
      if (provider.mode !== "async") throw new Error(`provider '${provider.id}' is sync but returned a prediction`);
      unattached = started.predictionId;
      const recorded = await deps.recordPrediction({
        jobId,
        replicatePredictionId: started.predictionId,
        modelVersion: started.modelVersion,
      });
      if (!recorded) throw new Error(`job ${jobId} no longer accepts prediction metadata`);
      unattached = null;
      return { status: 200, body: { jobId, predictionId: started.predictionId, status: "processing" } };
    }

    if (provider.mode !== "sync") throw new Error(`provider '${provider.id}' is async but returned result bytes`);
    const { outcome, resultPath } = await deps.complete(claimedJob, {
      bytes: started.bytes,
      contentType: started.contentType,
      modelVersion: started.modelVersion,
    });
    if (outcome === "row_already_terminal") {
      deps.captureMessage(`enhance/start: job ${jobId} was terminal before its result landed; result discarded`, {
        jobId,
      });
      await deps.flush();
    }
    // `indeterminate` was already reported by the completion helper; the row is
    // left for a late commit or the watchdog, and the object is kept.
    return { status: 200, body: { jobId, status: outcome, resultPath } };
  } catch (err) {
    // The job left `processing` (a cancel during the source download) before the
    // provider sent anything: the row is already terminal, so no failure write
    // and no Sentry event — one log line says the call was skipped (F3).
    if (err instanceof JobReleasedError) {
      deps.providerDeps.warn(`enhance/start: ${err.message}`);
      return { status: 200, body: { skipped: "job_no_longer_processing" } };
    }
    // Compensation: a prediction the row never recorded would bill unseen (review F2).
    if (unattached && provider.cancel) {
      try {
        const result = await provider.cancel(unattached, deps.providerDeps);
        if (result === "no_token") {
          deps.providerDeps.warn(
            `enhance/start: could not cancel unattached prediction ${unattached}: no provider token — ` +
              `it was NOT stopped and keeps billing until it finishes`,
          );
        }
      } catch (cancelErr) {
        deps.captureException(cancelErr, { operation: "prediction.cancel", jobId });
      }
    }
    const message = errorMessage(err);
    // Sentry holds the detail; the row gets the code only. Captured first, so the
    // failure is recorded even if the write below throws; flushed after the
    // write, so a failed write's own event is sent too (impl review phase 3, F1).
    deps.captureException(err, { operation: claimed ? "start.provider" : "start.prepare", jobId });
    const errorCode = err instanceof ProviderStartError ? err.errorCode : "start_failed";
    await writeFailure(deps, { jobId, errorCode, fromStatus: claimed ? "processing" : "queued" });
    await deps.flush();
    return { status: 500, body: { error: { code: errorCode, message } } };
  }
}

/** Data API shape of the bounded read: the job row with its path embedded. */
type JobRowWithPath = PhotoJob & { cloud_paths: { provider: string } | null };

/**
 * The production bounded read: `jobs` joined to `cloud_paths` through the
 * service-role Data API, aborted by `signal`. `jobs.path_id` is NOT NULL with a
 * foreign key, so the inner join loses no job.
 */
export async function readJobWithProvider(
  admin: SupabaseClient,
  jobId: string,
  signal: AbortSignal,
): Promise<JobWithProvider | null> {
  const { data, error } = (await admin
    .from("jobs")
    .select("*, cloud_paths!inner(provider)")
    .eq("id", jobId)
    .abortSignal(signal)
    .maybeSingle()) as { data: JobRowWithPath | null; error: { message: string } | null };
  if (error) {
    throw new Error(`readJobWithProvider: failed to read job ${jobId}: ${error.message}`);
  }
  if (!data) return null;
  const { cloud_paths: path, ...job } = data;
  if (!path) {
    throw new Error(`readJobWithProvider: job ${jobId} has no readable path '${data.path_id}'`);
  }
  return { job, provider: path.provider };
}
