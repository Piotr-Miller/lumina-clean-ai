import { useEffect, useState } from "react";
import { REALTIME_SUBSCRIBE_STATES, type RealtimeChannel } from "@supabase/supabase-js";
import * as Sentry from "@sentry/astro";
import { STRINGS } from "@/lib/enhance-strings";
import { createBrowserClient } from "@/lib/supabase-browser";
import { loadCloudResult } from "@/lib/services/cloud-result.client";
import { maybePostprocessCloudResult } from "@/lib/services/cloud-result-postprocess.client";
import { deriveDownloadName } from "@/lib/engines/image-helpers";
import { MAXIM_PROCESSING_WATCHDOG_MS, PROCESSING_WATCHDOG_MS } from "@/lib/cloud-path-mode";
import type { PhotoJobStatus } from "@/types";
import {
  deriveCloudPhase,
  deriveDisplayError,
  isAlphaInputFailure,
  isTerminalStatus,
  shouldArmProcessingBudget,
  shouldFailAfterQueuedReRead,
  toJobSnapshot,
  JOB_SNAPSHOT_COLUMNS,
  type CloudJobPhase,
  type JobSnapshot,
  type JobSnapshotRow,
} from "./cloud-job-decisions";

// `CloudJobPhase` + the decision predicates now live in `cloud-job-decisions.ts`
// (pure, Node-unit-testable — test-plan §2 Risk #6). Re-exported so existing
// `import { CloudJobPhase } from "@/components/hooks/useCloudJob"` consumers stay valid.
export type { CloudJobPhase };

export interface CloudJobState {
  /** Coarse phase: `idle` before submit, then `processing` → `succeeded`/`failed`. */
  phase: CloudJobPhase;
  /** Live job status pushed via Realtime; `null` until the first event arrives. */
  status: PhotoJobStatus | null;
  /**
   * True once the wait has run long enough to look like a cold model boot
   * (Phase-0: ~2 min typical, >300s under load). Drives a reassurance line so a long
   * spinner doesn't read as "stuck"; warm runs (~5s) never trip it.
   */
  coldStartHint: boolean;
  /** Signed read URL for the result object, set once `succeeded` and loaded. */
  afterUrl: string | null;
  /** Result bytes for `DownloadButton`; set alongside `afterUrl`. */
  resultBlob: Blob | null;
  /** Intrinsic result dimensions for `BeforeAfterSlider`; set alongside `afterUrl`. */
  resultWidth: number | null;
  resultHeight: number | null;
  /** Suggested download filename (derived from the source name + result mime). */
  downloadName: string | null;
  /** User-facing error for a failed pipeline, a load failure, or a timeout; else `null`. */
  errorMessage: string | null;
  /**
   * True when a `failed` job is the RGBA/alpha-channel rejection (Bread needs a
   * 3-channel RGB input; `error_code` `input_has_alpha`). Lets the workspace gate
   * the Convert-to-RGB recovery button without re-parsing the display string.
   */
  isRgbaError: boolean;
}

export interface UseCloudJobArgs {
  /** Publishable Supabase URL; `null` when the SSR layer couldn't resolve it. */
  url: string | null;
  /** Publishable anon key (RLS-gated); `null` when unresolved. */
  anonKey: string | null;
  /** Short-lived user JWT; `null` for anonymous visitors (no subscription). */
  accessToken: string | null;
  /** The job to watch; `null` before submit and after Start-over (`reset()`). */
  jobId: string | null;
  /** Original upload filename, for the download name; `null` falls back to a generic. */
  sourceFileName: string | null;
  /** Server-resolved chroma post-pass gate (runtime secret via SSR prop); when false the pass is skipped. */
  chromaEnabled: boolean;
  /**
   * The processing budget, armed on the first `processing` event. Defaults to
   * {@link PROCESSING_WATCHDOG_MS}; the workspace passes `processingWatchdogMsFor(mode)`,
   * which is {@link MAXIM_PROCESSING_WATCHDOG_MS} on the MAXIM path.
   */
  processingWatchdogMs?: number;
}

/** Short TTL for the result read URL; re-minted on demand if it ever expires. */
const RESULT_URL_TTL_SECONDS = 300;
/**
 * Two-phase watchdog budgets (Phase-0 cold-start finding: a scaled-to-zero Bread
 * model boots in ~118–135s, then predicts in ~3s; warm is ~4s end-to-end).
 *
 * A single fixed timeout can't win — short enough to fail genuine stalls fast
 * also false-fails every cold boot. So we split on the `processing` transition,
 * which is the proof the pipeline engaged:
 *  - QUEUED→PROCESSING must be quick; if the row never reaches `processing` the
 *    webhook never fired / the flag is off / `/start` died — fail fast.
 *  - Once `processing`, Replicate has the job and a cold boot is "slow but
 *    working", so allow a much longer budget (ceiling + predict + callback +
 *    result fetch) before declaring a stall. Cold boots >300s were observed
 *    under platform load, so the budget is 300s (5 min) — above that tail with
 *    margin. The MAXIM path gets 600s (`MAXIM_PROCESSING_WATCHDOG_MS`): one cold
 *    MAXIM call took 460s end to end. The caller picks the budget per path mode
 *    (`processingWatchdogMs`).
 *
 * This `processing` budget is a UX-patience timeout (fail a truly-stuck job to a
 * clear retry), deliberately DECOUPLED from — and shorter than — the Edge
 * Function's 3600s source signed-URL TTL (`SOURCE_URL_TTL_SECONDS`). The TTL is
 * sized generously so the source URL is never the failure cause; this watchdog
 * is a separate concern and must not be "aligned" to it.
 *
 * Exported so `tests/cloud-timings.test.ts` can assert the design invariants
 * (reassurance before fail; two-phase ordering; cold-boot floor).
 */
export const QUEUED_WATCHDOG_MS = 30_000;
// The processing budgets live beside the path modes (`@/lib/cloud-path-mode`): 300 s by
// default and 600 s for MAXIM, whose one measured cold call took 460 s end to end
// (change `maxim-cloud-path`). Re-exported here so the timing tests keep their imports.
export { MAXIM_PROCESSING_WATCHDOG_MS, PROCESSING_WATCHDOG_MS };
/** Show the cold-start reassurance line if still waiting after this. */
export const SLOW_HINT_MS = 25_000;
const TIMEOUT_ENDPOINT = "/api/enhance/cloud/timeout";

const RESULT_LOAD_MESSAGE = STRINGS.cloudErrors.resultLoad;

/**
 * Subscribes the browser to its own `jobs` row, drives it from the live status
 * the async pipeline pushes (S-04), and on `succeeded` mints a signed read URL
 * for the result + decodes it into the render-ready bundle the before/after
 * slider and download button need.
 *
 * One subscription per `jobId`: the effect (re)subscribes when a non-null
 * `jobId` appears and tears down on unmount, on Start-over (`jobId → null` via
 * `useCloudSubmit.reset()`), and on any auth/config change — clearing the live
 * state so one job's status never crosses into the next.
 *
 * A two-phase watchdog backstops the async fire-and-forget enqueue (lesson:
 * pg_net/webhook stalls leave the row pending forever) while tolerating Bread's
 * cold-start (Phase-0: ~135s boot). A short budget covers `queued → processing`
 * (if the row never engages, fail fast); a long one covers `processing →
 * terminal` (a cold boot is slow but working). On expiry the browser POSTs
 * `/api/enhance/cloud/timeout`, which flips the still-pending row to `failed`
 * via an owner-scoped guarded update (a Replicate success that already landed is
 * left untouched). The user sees the timeout error only when their own
 * subscription hasn't delivered a terminal event first.
 *
 * A one-shot catch-up read after subscribing folds in any transition that
 * landed BEFORE the subscription was live (the channel only delivers future
 * events): without it a missed `processing` would let the queued watchdog
 * false-fail a cold boot, and a missed terminal would never render.
 *
 * Anonymous visitors (no `accessToken`) never subscribe: the Local engine is
 * their path and the RLS-scoped channel would deliver nothing anyway.
 */
export function useCloudJob({
  url,
  anonKey,
  accessToken,
  jobId,
  sourceFileName,
  chromaEnabled,
  processingWatchdogMs = PROCESSING_WATCHDOG_MS,
}: UseCloudJobArgs): CloudJobState {
  const [status, setStatus] = useState<PhotoJobStatus | null>(null);
  const [resultPath, setResultPath] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [result, setResult] = useState<{ afterUrl: string; blob: Blob; width: number; height: number } | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [timedOut, setTimedOut] = useState(false);
  const [coldStartHint, setColdStartHint] = useState(false);

  // Subscribe + watchdog. Re-runs on any input change; the cleanup resets all
  // live state so a stale status/result never bleeds into the next job.
  useEffect(() => {
    if (!jobId || !url || !anonKey || !accessToken) {
      return;
    }

    let channel: RealtimeChannel | null = null;
    let cancelled = false;
    let terminal = false;
    let sawProcessing = false;
    // One holder so the helper closures can read/clear timers without a
    // use-before-define forward reference (and without `let` reassignment):
    // `queued` (phase-1), `hint` (cold-start affordance), `processing` (phase-2).
    const timers: {
      queued?: ReturnType<typeof setTimeout>;
      hint?: ReturnType<typeof setTimeout>;
      processing?: ReturnType<typeof setTimeout>;
    } = {};
    // Aborts the in-flight timeout POST on teardown so a Start-over/unmount
    // doesn't leave an untracked request running (the route is idempotent, so
    // the abort is just hygiene, not correctness).
    const abort = new AbortController();
    const client = createBrowserClient(url, anonKey, accessToken);

    const failByTimeout = () => {
      if (cancelled || terminal) return;
      // Genuinely stuck — fail the still-pending row server-side (owner-scoped,
      // idempotent) and surface the timeout locally.
      setTimedOut(true);
      void fetch(TIMEOUT_ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jobId }),
        signal: abort.signal,
      }).catch(() => {
        // Best-effort: the user already sees the timeout; a failed/aborted POST
        // just leaves the row pending for an operator sweep.
      });
    };

    const clearTimers = () => {
      if (timers.queued) clearTimeout(timers.queued);
      if (timers.hint) clearTimeout(timers.hint);
      if (timers.processing) clearTimeout(timers.processing);
    };

    // Fold a status snapshot (catch-up read or pushed event) into state + the
    // watchdog. Idempotent + monotonic: the `terminal` guard stops a late event
    // reviving a closed job; `sawProcessing` arms the long budget exactly once.
    const applyStatus = ({ status: next, resultPath: nextResultPath, errorCode: nextErrorCode }: JobSnapshot) => {
      if (cancelled || terminal) return;
      if (shouldArmProcessingBudget(next, sawProcessing)) {
        sawProcessing = true;
        if (timers.queued) clearTimeout(timers.queued); // pipeline engaged — swap to the cold-boot budget
        timers.processing = setTimeout(failByTimeout, processingWatchdogMs);
      }
      if (isTerminalStatus(next)) {
        terminal = true;
        clearTimers();
        setColdStartHint(false);
      }
      setStatus(next);
      setResultPath(nextResultPath);
      setErrorCode(nextErrorCode);
    };

    // Authoritative one-shot read of the row, folded in via applyStatus. Used
    // for the post-SUBSCRIBED catch-up and the queued-deadline re-check. RLS
    // (`jobs_select_own`) scopes it to this user via the JWT bearer.
    const syncFromRead = () =>
      client
        .from("jobs")
        .select(JOB_SNAPSHOT_COLUMNS)
        .eq("id", jobId)
        .maybeSingle()
        .then((res) => {
          const row = (res as { data: JobSnapshotRow | null }).data;
          if (row) applyStatus(toJobSnapshot(row));
          return row ? row.status : null;
        });

    // Queued-deadline handler — do NOT blindly fail. The `queued → processing`
    // event can be missed in the subscribe gap (and the channel never replays
    // it), so a blind fail would kill a cold boot that genuinely reached
    // `processing`. Re-read authoritatively: only a row STILL `queued` is a
    // real stall (webhook never fired / flag off / `/start` died); a row that
    // has advanced is folded in (arming the long budget, or rendering/failing).
    const onQueuedDeadline = () => {
      if (cancelled || terminal || sawProcessing) return;
      void syncFromRead().then((current) => {
        if (cancelled || terminal || sawProcessing) return;
        if (shouldFailAfterQueuedReRead(current)) failByTimeout();
      });
    };

    // Phase 1 of the watchdog: the row must leave `queued` quickly (re-checked).
    timers.queued = setTimeout(onQueuedDeadline, QUEUED_WATCHDOG_MS);
    // Progressive reassurance: a cold first-run after idle can take a few minutes.
    timers.hint = setTimeout(() => {
      if (cancelled || terminal) return;
      setColdStartHint(true);
    }, SLOW_HINT_MS);

    // Lesson #3: the Realtime WebSocket authenticates separately from REST —
    // `setAuth(jwt)` must resolve BEFORE `.subscribe()`, or the RLS-scoped
    // UPDATE is silently dropped (connects as anon, `auth.uid()` is null).
    void client.realtime
      .setAuth(accessToken)
      .then(() => {
        if (cancelled) return;
        channel = client
          .channel(`job-${jobId}`)
          .on<JobSnapshotRow>(
            "postgres_changes",
            { event: "UPDATE", schema: "public", table: "jobs", filter: `id=eq.${jobId}` },
            (payload) => {
              applyStatus(toJobSnapshot(payload.new));
            },
          )
          .subscribe((subStatus) => {
            // Catch-up read once the channel is live: the subscription delivers
            // only future events, but the row may already have advanced before
            // now. (Re)reading on every SUBSCRIBED also re-syncs after a reconnect.
            if (subStatus !== REALTIME_SUBSCRIBE_STATES.SUBSCRIBED || cancelled) return;
            void syncFromRead();
          });
      })
      .catch((err: unknown) => {
        // A rejected setAuth (or a throw while wiring the channel) means the
        // subscription never establishes; the watchdog still fails the job, but
        // surface the real cause so it isn't misread as a generic timeout.
        // eslint-disable-next-line no-console
        console.warn("useCloudJob: realtime setAuth/subscribe failed:", err instanceof Error ? err.message : err);
      });

    return () => {
      cancelled = true;
      clearTimers();
      abort.abort(); // cancel any in-flight timeout POST
      // Reset live state so a stale status/result never bleeds into the next job.
      setStatus(null);
      setResultPath(null);
      setErrorCode(null);
      setResult(null);
      setLoadError(null);
      setTimedOut(false);
      setColdStartHint(false);
      // Tear down the channel AND this run's client socket. `unsubscribe()`
      // alone leaves the WebSocket open (heartbeating) until GC, so every
      // Start-over/resubmit would orphan a socket; `removeChannel` +
      // `realtime.disconnect()` releases both. `disconnect()` is also called
      // unconditionally to cover teardown before `setAuth` resolved (channel
      // never assigned, but the socket may already be connecting).
      if (channel) {
        void client.removeChannel(channel);
      }
      void client.realtime.disconnect();
    };
  }, [url, anonKey, accessToken, jobId, processingWatchdogMs]);

  // On `succeeded`, mint a signed read URL for the result and load it into the
  // render-ready bundle (dimensions + Blob). Separate effect so it reacts to
  // the pushed status without re-opening the subscription.
  useEffect(() => {
    if (status !== "succeeded" || !resultPath || !url || !anonKey || !accessToken) {
      return;
    }
    let cancelled = false;
    // Tracks the object URL minted for a processed (chroma post-pass) Blob so it
    // can be revoked on teardown. Stays null when the pass is disabled or falls
    // back — the raw signed URL is never an object URL and must never be revoked.
    let processedObjectUrl: string | null = null;
    const client = createBrowserClient(url, anonKey, accessToken);
    // A `.then` chain (not an async IIFE) so the `cancelled` guard reads as a
    // genuine post-unmount check — TS widens a captured `let` referenced from a
    // deferred callback, mirroring the subscribe effect above.
    void client.storage
      .from("photos")
      .createSignedUrl(resultPath, RESULT_URL_TTL_SECONDS)
      .then(({ data, error }) => {
        if (error) {
          throw new Error(error.message);
        }
        const afterUrl = data.signedUrl;
        return loadCloudResult(afterUrl).then((loaded) => ({ afterUrl, loaded }));
      })
      .then(({ afterUrl, loaded }) => {
        // Guard before the async pass: a job/input change between the fetch and
        // here must not publish a stale result.
        if (cancelled) return;
        // Chroma post-pass (default-OFF). On success the processed JPEG feeds
        // BOTH slider and download via one managed object URL; disabled or any
        // fallback retains the raw signed URL + raw Blob byte-for-byte.
        const postpassStart = performance.now();
        return maybePostprocessCloudResult({
          enabled: chromaEnabled,
          blob: loaded.blob,
          width: loaded.width,
          height: loaded.height,
        }).then((outcome) => {
          // Guard again after the async pass for the same stale-job reason.
          if (cancelled) return;
          // Telemetry (Phase 3) — dormant while the flag is OFF (disabled → no
          // fallbackReason and not processed, so neither branch fires). Payloads
          // are scrub-safe (bounded reason + integer dims, no URL/PII) and the
          // global `scrubEvent` runs on send. Must not reorder the mint/setResult.
          const durationMs = Math.round(performance.now() - postpassStart);
          if (outcome.fallbackReason) {
            // Quality degradation, not result loss: the raw result still renders.
            // eslint-disable-next-line no-console
            console.warn("useCloudJob: chroma post-pass fell back to raw result:", outcome.fallbackReason);
            // Degraded path → a standalone event so fallback-rate + reason are queryable.
            Sentry.captureMessage("chroma post-pass: fell back to raw result", {
              level: "warning",
              extra: { fallbackReason: outcome.fallbackReason, width: loaded.width, height: loaded.height, durationMs },
            });
          } else if (outcome.processed) {
            // Success → a low-volume event so run-rate is queryable (the Phase-5
            // telemetry gate needs run-rate, not just fallback-rate). Quota is a
            // non-issue: prod is bounded by the Cloud AI job caps (≤ a few/day,
            // held in `cloud_settings` / `cloud_paths`); add sampling only if
            // those caps rise materially. Scrub-safe (int dims +
            // duration; the global scrubEvent runs on send).
            Sentry.captureMessage("chroma post-pass applied", {
              level: "info",
              extra: { width: loaded.width, height: loaded.height, durationMs },
            });
          }
          let displayUrl = afterUrl;
          if (outcome.processed) {
            processedObjectUrl = URL.createObjectURL(outcome.blob);
            displayUrl = processedObjectUrl;
          }
          setResult({ afterUrl: displayUrl, blob: outcome.blob, width: loaded.width, height: loaded.height });
        });
      })
      .catch(() => {
        if (cancelled) return;
        setLoadError(RESULT_LOAD_MESSAGE);
      });
    return () => {
      cancelled = true;
      // Revoke only the generated object URL (never the signed URL). This is the
      // sole revoke site: correct because a job/input change re-runs this effect
      // and React runs THIS cleanup (revoking the prior URL) before the next run
      // mints a new one — so each minted URL is revoked exactly once, with no
      // same-job replace window (there's no `await` between createObjectURL and
      // setResult above). If a future refactor decouples minting from this
      // effect's lifecycle, switch to a `urlsRef` revoke-prior pattern (cf.
      // `useLocalEnhance`) instead of relying on cleanup ordering.
      if (processedObjectUrl) URL.revokeObjectURL(processedObjectUrl);
    };
  }, [status, resultPath, url, anonKey, accessToken, chromaEnabled]);

  // `succeeded` always wins (even if a timeout watchdog also fired in a rare
  // race): a real result must render, never a stale timeout. While the result
  // URL is still loading, stay in `processing`.
  const phase = deriveCloudPhase({ jobId, status, hasResult: result !== null, timedOut, loadError });

  // The failure copy is chosen by the row's `error_code` alone; its
  // `error_message` is never shown. Before a row-level `failed` lands, the local
  // `timedOut` flag shows the timeout copy — the same string the `timeout` code
  // maps to, so there's no flicker when the timeout route's write arrives.
  const displayError = deriveDisplayError({ phase, status, timedOut, loadError, errorCode });

  // The Convert-to-RGB button keys off the `input_has_alpha` code (phase-gated,
  // so it only reads true on an actual failure).
  const isRgbaError = isAlphaInputFailure(phase, errorCode);

  return {
    phase,
    status,
    coldStartHint: coldStartHint && phase === "processing",
    afterUrl: result?.afterUrl ?? null,
    resultBlob: result?.blob ?? null,
    resultWidth: result?.width ?? null,
    resultHeight: result?.height ?? null,
    downloadName: result ? deriveDownloadName(sourceFileName ?? "photo", result.blob.type) : null,
    errorMessage: displayError,
    isRgbaError,
  };
}
