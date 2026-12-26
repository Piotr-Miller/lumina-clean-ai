/**
 * One Auto analysis of a photo (change `local-auto-deterministic-sample`): the exact sample in a
 * Web Worker, matched to its request, cancellable, timed out after 20 s. If the worker cannot give
 * it, the result is today's canvas sample, and the failure is reported, with what it cost, never
 * swallowed.
 *
 * Every browser dependency is injected (`AnalyzeDeps`), so the lifecycle is unit-tested in Node
 * with a fake worker and fake timers (`tests/auto-sample-client.test.ts`). The only browser code
 * here is {@link createAutoSampleWorker}.
 */
import type { AutoSampleReply, AutoSampleRequest, LumaStats } from "./types";

/** How long the worker gets before Auto falls back to the canvas sample. */
export const AUTO_SAMPLE_TIMEOUT_MS = 20_000;

/** Where an analysis's stats came from: the worker's exact sample, or the canvas fallback. */
export type AutoSampleSource = "exact" | "canvas";

/** Why an analysis fell back to the canvas sample. */
export type AutoSampleFailure = "unsupported" | "error" | "timeout";

/** What the canvas fallback gave: its estimate, or nothing because it threw too. */
export type AutoSampleFallbackOutcome = "canvas" | "none";

/** What a fallback costs the user, in the report's own words. */
export const AUTO_SAMPLE_FALLBACK_CONSEQUENCE = "Auto used the canvas estimate, which can differ by browser";

/** What a fallback that threw too costs the user. */
export const AUTO_SAMPLE_NO_AUTO_CONSEQUENCE = "No Auto for this photo; the sliders keep their values";

/** The Sentry warning for a fallback: the reason, the error's class name, the outcome and the integer size. */
export interface AutoSampleFallbackReport {
  message: string;
  extra: {
    reason: AutoSampleFailure;
    error: string | null;
    outcome: AutoSampleFallbackOutcome;
    width: number;
    height: number;
    consequence: string;
  };
}

/**
 * Describe a fallback for Sentry, as it turned out. Scrub-safe: no file name, no message text,
 * only the reason, the error's class name, the outcome and the photo's size, rounded to integers.
 */
export function describeAutoSampleFallback(
  reason: AutoSampleFailure,
  error: string | null,
  outcome: AutoSampleFallbackOutcome,
  width: number,
  height: number,
): AutoSampleFallbackReport {
  const canvas = outcome === "canvas";
  return {
    message: canvas
      ? `auto sample fell back to the canvas estimate: ${reason}`
      : `auto sample failed, and so did the canvas estimate: ${reason}`,
    extra: {
      reason,
      error,
      outcome,
      width: Math.round(width),
      height: Math.round(height),
      consequence: canvas ? AUTO_SAMPLE_FALLBACK_CONSEQUENCE : AUTO_SAMPLE_NO_AUTO_CONSEQUENCE,
    },
  };
}

/** The part of a `Worker` an analysis uses. */
export interface AutoSampleWorker {
  postMessage(message: AutoSampleRequest): void;
  terminate(): void;
  onmessage: ((event: MessageEvent<AutoSampleReply>) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
  onmessageerror: ((event: MessageEvent) => void) | null;
}

export interface AnalyzeDeps {
  /**
   * A new worker, or `null` when this browser cannot run one (see {@link createAutoSampleWorker}).
   * A throw counts as a worker error, not as unsupported.
   */
  createWorker: () => AutoSampleWorker | null;
  /** The canvas sample, used when the worker cannot answer. May throw. */
  fallback: () => LumaStats;
  /**
   * Called once, after the fallback ran and the result settled: `outcome` is `"canvas"` when the
   * fallback gave stats and `"none"` when it threw. `error` is the worker's error class name when
   * it sent one, otherwise `null`.
   */
  report: (reason: AutoSampleFailure, error: string | null, outcome: AutoSampleFallbackOutcome) => void;
  setTimer?: (callback: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
  timeoutMs?: number;
}

export interface AutoSampleResult {
  stats: LumaStats;
  source: AutoSampleSource;
}

export interface AutoAnalysis {
  /**
   * The exact sample, or the canvas fallback, then a report. Rejects only if the fallback throws.
   * Never settles after {@link AutoAnalysis.cancel}.
   */
  result: Promise<AutoSampleResult>;
  /** Stop the analysis: terminates its worker and settles nothing further. */
  cancel: () => void;
}

let nextId = 1;

/** An error's class name only: a message could carry file data. */
function errorName(error: unknown): string {
  return error instanceof Error ? error.name : "Error";
}

/**
 * The production worker, or `null` when this browser lacks `Worker`, `OffscreenCanvas` or
 * `createImageBitmap`. The `new Worker(new URL(…, import.meta.url), { type: "module" })` form is
 * the one Vite recognizes and bundles; keep it literal.
 */
export function createAutoSampleWorker(): AutoSampleWorker | null {
  if (
    typeof Worker === "undefined" ||
    typeof OffscreenCanvas === "undefined" ||
    typeof createImageBitmap === "undefined"
  ) {
    return null;
  }
  return new Worker(new URL("./auto-sample.worker.ts", import.meta.url), { type: "module" });
}

/**
 * Start one Auto analysis of `file`. Each analysis has its own worker, terminated once it has
 * answered, failed, timed out or been cancelled. A late reply, or one for another request, is
 * ignored.
 */
export function analyzePhoto(file: Blob, deps: AnalyzeDeps): AutoAnalysis {
  const setTimer = deps.setTimer ?? ((callback: () => void, ms: number) => setTimeout(callback, ms));
  const clearTimer =
    deps.clearTimer ??
    ((handle: unknown) => {
      clearTimeout(handle as ReturnType<typeof setTimeout>);
    });
  const id = nextId++;
  let done = false;
  let worker: AutoSampleWorker | null = null;
  let timer: unknown = null;
  let resolve!: (value: AutoSampleResult) => void;
  let reject!: (reason: unknown) => void;
  const result = new Promise<AutoSampleResult>((res, rej) => {
    resolve = res;
    reject = rej;
  });

  const stop = () => {
    done = true;
    if (timer !== null) clearTimer(timer);
    timer = null;
    if (worker) {
      worker.onmessage = null;
      worker.onerror = null;
      worker.onmessageerror = null;
      worker.terminate();
    }
    worker = null;
  };

  // Settle first, report second: the report says what the user actually got, and a report that
  // throws cannot leave the result pending.
  const fallBack = (reason: AutoSampleFailure, error: string | null) => {
    if (done) return;
    stop();
    let stats: LumaStats;
    try {
      stats = deps.fallback();
    } catch (fallbackError) {
      reject(fallbackError);
      deps.report(reason, error, "none");
      return;
    }
    resolve({ stats, source: "canvas" });
    deps.report(reason, error, "canvas");
  };

  try {
    worker = deps.createWorker();
  } catch (error) {
    // The APIs exist but the worker would not start (a CSP or a failed module load, say).
    fallBack("error", errorName(error));
    return { result, cancel: stop };
  }
  if (!worker) {
    fallBack("unsupported", null);
    return { result, cancel: stop };
  }

  worker.onmessage = (event) => {
    const reply = event.data;
    if (done || reply.id !== id) return;
    if (reply.ok) {
      stop();
      resolve({ stats: reply.stats, source: "exact" });
    } else {
      fallBack("error", reply.error);
    }
  };
  worker.onerror = (event) => {
    event.preventDefault();
    fallBack("error", null);
  };
  worker.onmessageerror = () => {
    fallBack("error", null);
  };
  timer = setTimer(() => {
    fallBack("timeout", null);
  }, deps.timeoutMs ?? AUTO_SAMPLE_TIMEOUT_MS);
  try {
    worker.postMessage({ id, file });
  } catch (error) {
    fallBack("error", errorName(error));
  }

  return { result, cancel: stop };
}
