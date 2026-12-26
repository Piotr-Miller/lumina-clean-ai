import { afterEach, describe, expect, it, vi } from "vitest";
import {
  analyzePhoto,
  AUTO_SAMPLE_FALLBACK_CONSEQUENCE,
  AUTO_SAMPLE_NO_AUTO_CONSEQUENCE,
  AUTO_SAMPLE_TIMEOUT_MS,
  createAutoSampleWorker,
  describeAutoSampleFallback,
  type AnalyzeDeps,
  type AutoSampleWorker,
} from "@/lib/engines/auto-sample.client";
import type { AutoSampleReply, AutoSampleRequest, LumaStats } from "@/lib/engines/types";

/**
 * The Auto analysis lifecycle (change `local-auto-deterministic-sample`): the worker's exact
 * sample when it answers, otherwise the canvas fallback with one report naming why. Also checks
 * that a stale or late reply is ignored and that a cancelled analysis settles nothing.
 */

const EXACT: LumaStats = {
  mean: 0.12,
  p05: 0.02,
  p25: 0.06,
  p50: 0.1,
  p75: 0.15,
  p95: 0.4,
  p99: 0.8,
  shadowRatio: 0.7,
  highlightRatio: 0.01,
  clipRatio: 0.0073,
};
const CANVAS: LumaStats = { ...EXACT, clipRatio: 0.0046 };

class FakeWorker implements AutoSampleWorker {
  onmessage: ((event: MessageEvent<AutoSampleReply>) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  onmessageerror: ((event: MessageEvent) => void) | null = null;
  posted: AutoSampleRequest[] = [];
  terminated = 0;
  postMessage(message: AutoSampleRequest): void {
    this.posted.push(message);
  }
  terminate(): void {
    this.terminated++;
  }
  /** The id of the one request this worker received. */
  get requestId(): number {
    expect(this.posted).toHaveLength(1);
    return this.posted[0].id;
  }
}

/** Deps around one fake worker, with timers and calls recorded. */
function setup(overrides: Partial<AnalyzeDeps> = {}) {
  const worker = new FakeWorker();
  const timers: { callback: () => void; ms: number; handle: number }[] = [];
  const cleared: unknown[] = [];
  const calls: string[] = [];
  const report = vi.fn((reason: string, error: string | null, outcome: string) => {
    calls.push(`report:${reason}:${String(error)}:${outcome}`);
  });
  const fallback = vi.fn(() => {
    calls.push("fallback");
    return CANVAS;
  });
  const deps: AnalyzeDeps = {
    createWorker: () => worker,
    fallback,
    report,
    setTimer: (callback, ms) => {
      const handle = timers.length + 1;
      timers.push({ callback, ms, handle });
      return handle;
    },
    clearTimer: (handle) => cleared.push(handle),
    ...overrides,
  };
  return { worker, timers, cleared, calls, report, fallback, deps };
}

const FILE = new Blob([new Uint8Array([0xff, 0xd8, 0xff])], { type: "image/jpeg" });

/** Whether `promise` has settled once pending microtasks have run. */
async function settled(promise: Promise<unknown>): Promise<boolean> {
  let state = false;
  void promise.then(
    () => (state = true),
    () => (state = true),
  );
  await new Promise((r) => setTimeout(r, 0));
  return state;
}

describe("analyzePhoto — the worker answers", () => {
  it("resolves with the exact sample, then terminates the worker and clears the timer", async () => {
    const { worker, timers, cleared, report, fallback, deps } = setup();
    const analysis = analyzePhoto(FILE, deps);
    expect(worker.posted[0].file).toBe(FILE);
    expect(timers).toHaveLength(1);
    expect(timers[0].ms).toBe(AUTO_SAMPLE_TIMEOUT_MS);
    worker.onmessage?.({
      data: { id: worker.requestId, ok: true, stats: EXACT, width: 4032, height: 3024 },
    } as MessageEvent<AutoSampleReply>);
    await expect(analysis.result).resolves.toEqual({ stats: EXACT, source: "exact" });
    expect(worker.terminated).toBe(1);
    expect(cleared).toEqual([timers[0].handle]);
    expect(report).not.toHaveBeenCalled();
    expect(fallback).not.toHaveBeenCalled();
  });

  it("ignores a reply for another request, then takes its own", async () => {
    const { worker, deps } = setup();
    const analysis = analyzePhoto(FILE, deps);
    const id = worker.requestId;
    worker.onmessage?.({
      data: { id: id + 1000, ok: true, stats: CANVAS, width: 1, height: 1 },
    } as MessageEvent<AutoSampleReply>);
    expect(await settled(analysis.result)).toBe(false);
    worker.onmessage?.({ data: { id, ok: true, stats: EXACT, width: 1, height: 1 } } as MessageEvent<AutoSampleReply>);
    await expect(analysis.result).resolves.toEqual({ stats: EXACT, source: "exact" });
  });

  it("gives every analysis its own request id", () => {
    const a = setup();
    const b = setup();
    analyzePhoto(FILE, a.deps);
    analyzePhoto(FILE, b.deps);
    expect(a.worker.requestId).not.toBe(b.worker.requestId);
  });
});

describe("analyzePhoto — falls back to the canvas sample, then reports once", () => {
  it("on a failure reply, naming the worker's error", async () => {
    const { worker, calls, report, deps } = setup();
    const analysis = analyzePhoto(FILE, deps);
    worker.onmessage?.({
      data: { id: worker.requestId, ok: false, error: "EncodingError" },
    } as MessageEvent<AutoSampleReply>);
    await expect(analysis.result).resolves.toEqual({ stats: CANVAS, source: "canvas" });
    expect(report).toHaveBeenCalledTimes(1);
    expect(calls).toEqual(["fallback", "report:error:EncodingError:canvas"]);
    expect(worker.terminated).toBe(1);
  });

  it("on a worker error event, and keeps it from reaching the page's error handler", async () => {
    const { worker, calls, deps } = setup();
    const analysis = analyzePhoto(FILE, deps);
    // Node has no ErrorEvent; the client reads nothing an Event lacks.
    const event = new Event("error", { cancelable: true }) as ErrorEvent;
    worker.onerror?.(event);
    await expect(analysis.result).resolves.toEqual({ stats: CANVAS, source: "canvas" });
    expect(event.defaultPrevented).toBe(true);
    expect(calls).toEqual(["fallback", "report:error:null:canvas"]);
  });

  it("on a message the page cannot deserialize", async () => {
    const { worker, calls, deps } = setup();
    const analysis = analyzePhoto(FILE, deps);
    worker.onmessageerror?.(new Event("messageerror") as MessageEvent);
    await expect(analysis.result).resolves.toEqual({ stats: CANVAS, source: "canvas" });
    expect(calls).toEqual(["fallback", "report:error:null:canvas"]);
  });

  it("when this browser cannot run the worker, without starting a timer", async () => {
    const { timers, calls, deps } = setup({ createWorker: () => null });
    const analysis = analyzePhoto(FILE, deps);
    await expect(analysis.result).resolves.toEqual({ stats: CANVAS, source: "canvas" });
    expect(calls).toEqual(["fallback", "report:unsupported:null:canvas"]);
    expect(timers).toHaveLength(0);
  });

  it("when the worker will not start, naming the error", async () => {
    const { calls, deps } = setup({
      createWorker: () => {
        throw new DOMException("blocked", "SecurityError");
      },
    });
    await expect(analyzePhoto(FILE, deps).result).resolves.toEqual({ stats: CANVAS, source: "canvas" });
    expect(calls).toEqual(["fallback", "report:error:SecurityError:canvas"]);
  });

  it("when the request cannot be posted, naming the error", async () => {
    const { worker, calls, deps } = setup();
    worker.postMessage = () => {
      throw new DOMException("cannot clone", "DataCloneError");
    };
    await expect(analyzePhoto(FILE, deps).result).resolves.toEqual({ stats: CANVAS, source: "canvas" });
    expect(calls).toEqual(["fallback", "report:error:DataCloneError:canvas"]);
    expect(worker.terminated).toBe(1);
  });

  it("after 20 s without an answer, and ignores a reply that comes later", async () => {
    const { worker, timers, calls, report, deps } = setup();
    const analysis = analyzePhoto(FILE, deps);
    const id = worker.requestId;
    const onmessage = worker.onmessage;
    timers[0].callback();
    await expect(analysis.result).resolves.toEqual({ stats: CANVAS, source: "canvas" });
    expect(calls).toEqual(["fallback", "report:timeout:null:canvas"]);
    expect(worker.terminated).toBe(1);
    // The handler is detached on terminate; a reference kept from before changes nothing either.
    expect(worker.onmessage).toBeNull();
    onmessage?.({ data: { id, ok: true, stats: EXACT, width: 1, height: 1 } } as MessageEvent<AutoSampleReply>);
    await expect(analysis.result).resolves.toEqual({ stats: CANVAS, source: "canvas" });
    expect(report).toHaveBeenCalledTimes(1);
  });

  it("honours a custom timeout", () => {
    const { timers, deps } = setup({ timeoutMs: 1234 });
    analyzePhoto(FILE, deps);
    expect(timers[0].ms).toBe(1234);
  });

  it("rejects when the fallback itself throws, and reports that no Auto came of it", async () => {
    const boom = new Error("no canvas");
    const { worker, report, deps } = setup({
      fallback: () => {
        throw boom;
      },
    });
    const analysis = analyzePhoto(FILE, deps);
    worker.onmessage?.({ data: { id: worker.requestId, ok: false, error: "Error" } } as MessageEvent<AutoSampleReply>);
    await expect(analysis.result).rejects.toBe(boom);
    expect(report).toHaveBeenCalledTimes(1);
    expect(report).toHaveBeenCalledWith("error", "Error", "none");
  });

  it("still settles when the report itself throws", async () => {
    const { worker, deps } = setup({
      report: () => {
        throw new Error("sentry down");
      },
    });
    const analysis = analyzePhoto(FILE, deps);
    expect(() => {
      worker.onmessage?.({
        data: { id: worker.requestId, ok: false, error: "EncodingError" },
      } as MessageEvent<AutoSampleReply>);
    }).toThrow("sentry down");
    await expect(analysis.result).resolves.toEqual({ stats: CANVAS, source: "canvas" });
  });
});

describe("analyzePhoto — cancel", () => {
  it("terminates the worker, clears the timer and settles nothing afterwards", async () => {
    const { worker, timers, cleared, report, fallback, deps } = setup();
    const analysis = analyzePhoto(FILE, deps);
    const id = worker.requestId;
    const onmessage = worker.onmessage;
    const onerror = worker.onerror;
    analysis.cancel();
    expect(worker.terminated).toBe(1);
    expect(cleared).toEqual([timers[0].handle]);
    // Late events through references kept from before the cancel, and the timer firing anyway.
    onmessage?.({ data: { id, ok: true, stats: EXACT, width: 1, height: 1 } } as MessageEvent<AutoSampleReply>);
    onerror?.(new Event("error", { cancelable: true }) as ErrorEvent);
    timers[0].callback();
    expect(await settled(analysis.result)).toBe(false);
    expect(report).not.toHaveBeenCalled();
    expect(fallback).not.toHaveBeenCalled();
  });
});

describe("createAutoSampleWorker", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("returns null where Worker, OffscreenCanvas or createImageBitmap is missing", () => {
    const ctor = vi.fn();
    const all = { Worker: ctor, OffscreenCanvas: vi.fn(), createImageBitmap: vi.fn() };
    for (const missing of Object.keys(all)) {
      vi.unstubAllGlobals();
      for (const [name, value] of Object.entries(all)) vi.stubGlobal(name, name === missing ? undefined : value);
      expect(createAutoSampleWorker(), `without ${missing}`).toBeNull();
    }
    expect(ctor).not.toHaveBeenCalled();
  });

  it("starts the bundled module worker when every API is there", () => {
    const StubWorker = vi.fn();
    vi.stubGlobal("Worker", StubWorker);
    vi.stubGlobal("OffscreenCanvas", vi.fn());
    vi.stubGlobal("createImageBitmap", vi.fn());
    const worker = createAutoSampleWorker();
    expect(StubWorker).toHaveBeenCalledTimes(1);
    expect(worker).toBe(StubWorker.mock.instances[0]);
    const [url, options] = StubWorker.mock.calls[0] as [URL, WorkerOptions];
    expect(url.pathname).toMatch(/\/auto-sample\.worker\.ts$/);
    expect(options).toEqual({ type: "module" });
  });
});

describe("describeAutoSampleFallback", () => {
  it("names the reason, the error's class name, the outcome, the integer size and the consequence", () => {
    expect(describeAutoSampleFallback("error", "EncodingError", "canvas", 4032, 3024)).toStrictEqual({
      message: "auto sample fell back to the canvas estimate: error",
      extra: {
        reason: "error",
        error: "EncodingError",
        outcome: "canvas",
        width: 4032,
        height: 3024,
        consequence: AUTO_SAMPLE_FALLBACK_CONSEQUENCE,
      },
    });
    expect(AUTO_SAMPLE_FALLBACK_CONSEQUENCE).toBe("Auto used the canvas estimate, which can differ by browser");
  });

  it("says no Auto came of it when the canvas estimate failed too", () => {
    expect(describeAutoSampleFallback("unsupported", null, "none", 4032, 3024)).toStrictEqual({
      message: "auto sample failed, and so did the canvas estimate: unsupported",
      extra: {
        reason: "unsupported",
        error: null,
        outcome: "none",
        width: 4032,
        height: 3024,
        consequence: AUTO_SAMPLE_NO_AUTO_CONSEQUENCE,
      },
    });
    expect(AUTO_SAMPLE_NO_AUTO_CONSEQUENCE).toBe("No Auto for this photo; the sliders keep their values");
  });

  it("rounds the size and keeps a missing error as null", () => {
    expect(describeAutoSampleFallback("timeout", null, "canvas", 4031.6, 0.4).extra).toMatchObject({
      reason: "timeout",
      error: null,
      width: 4032,
      height: 0,
    });
  });
});
