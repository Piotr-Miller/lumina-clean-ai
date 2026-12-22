import { describe, expect, it } from "vitest";
import {
  createGammaPipeline,
  createLatestGate,
  gammaFallbackReason,
  renderGammaResult,
  type GammaOutcome,
  type PublishedRender,
  type RawCloudResult,
} from "@/lib/services/cloud-gamma.client";

// change `maxim-cloud-path` Phase 5: the MAXIM result with the current gamma, and its fallback to
// the raw MAXIM output when the browser cannot apply it (plan.md Definitions: "MAXIM result",
// "Live re-tune").
const raw: RawCloudResult = {
  blob: new Blob([new Uint8Array([137, 80, 78, 71])], { type: "image/png" }),
  width: 4,
  height: 3,
};

describe("renderGammaResult", () => {
  it("returns the processor's JPEG, rendered at the requested gamma", async () => {
    const jpeg = new Blob([new Uint8Array([255, 216])], { type: "image/jpeg" });
    const seen: number[] = [];
    const outcome = await renderGammaResult({
      raw,
      gamma: 1.55,
      processor: (r, gamma) => {
        expect(r).toBe(raw);
        seen.push(gamma);
        return Promise.resolve(jpeg);
      },
    });
    expect(outcome).toEqual({ blob: jpeg, processed: true, fallbackReason: null });
    expect(seen).toEqual([1.55]);
  });

  it("falls back to the raw MAXIM blob when the processor throws", async () => {
    const outcome = await renderGammaResult({
      raw,
      gamma: 1.2,
      processor: () => Promise.reject(new Error("canvas unavailable")),
    });
    expect(outcome.blob).toBe(raw.blob);
    expect(outcome.processed).toBe(false);
    expect(outcome.fallbackReason).toContain("canvas unavailable");
  });

  it("falls back on a non-Error rejection too", async () => {
    // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- the case under test
    const outcome = await renderGammaResult({ raw, gamma: 1.2, processor: () => Promise.reject("boom") });
    expect(outcome.blob).toBe(raw.blob);
    expect(outcome.fallbackReason).toBe("gamma render failed: unknown error");
  });
});

describe("gammaFallbackReason", () => {
  it("is bounded and carries no URL or token", () => {
    const err = new Error(
      `${"x".repeat(400)} https://abc.supabase.co/storage/v1/object/sign/results/a.png?token=SECRET123 blob:http://localhost:4321/0b6f`,
    );
    const reason = gammaFallbackReason(err);
    expect(reason.length).toBeLessThanOrEqual(160);
    expect(reason).not.toMatch(/https?:|blob:|SECRET123|supabase\.co/);
    // Cut, not emptied: the start of the error survives, marked as cut.
    expect(reason.startsWith("gamma render failed: Error: xxx")).toBe(true);
    expect(reason.endsWith("…")).toBe(true);
  });

  it("keeps a short reason whole, with no cut mark", () => {
    expect(gammaFallbackReason(new Error("boom"))).toBe("gamma render failed: Error: boom");
  });

  it("scrubs a plain http URL too (the local stack's signed URLs)", () => {
    const reason = gammaFallbackReason(new Error("GET http://127.0.0.1:54321/storage/v1/x?token=LOCAL456 failed"));
    expect(reason).toBe("gamma render failed: Error: GET <url> failed");
  });

  it("names a URL it removed", () => {
    const reason = gammaFallbackReason(new Error("fetch https://abc.supabase.co/x?token=SECRET123 failed"));
    expect(reason).toContain("<url>");
    expect(reason).not.toContain("SECRET123");
  });
});

describe("createLatestGate", () => {
  it("publishes only the latest of two renders that resolve out of order", async () => {
    const gate = createLatestGate();
    const published: string[] = [];
    let resolveFirst!: (v: string) => void;
    let resolveSecond!: (v: string) => void;
    const first = new Promise<string>((r) => (resolveFirst = r));
    const second = new Promise<string>((r) => (resolveSecond = r));
    const t1 = gate.begin();
    const t2 = gate.begin();
    const done = Promise.all([
      first.then((v) => gate.isLatest(t1) && published.push(v)),
      second.then((v) => gate.isLatest(t2) && published.push(v)),
    ]);
    resolveSecond("gamma 1.6");
    resolveFirst("gamma 1.2");
    await done;
    expect(published).toEqual(["gamma 1.6"]);
  });

  it("discards an in-flight render after cancel (Start over mid-render)", () => {
    const gate = createLatestGate();
    const token = gate.begin();
    gate.cancel();
    expect(gate.isLatest(token)).toBe(false);
  });

  it("discards both overlapping renders after cancel (Phase 5 review F4)", () => {
    const gate = createLatestGate();
    const first = gate.begin();
    const second = gate.begin();
    gate.cancel();
    expect(gate.isLatest(first)).toBe(false);
    expect(gate.isLatest(second)).toBe(false);
  });

  it("keeps the latest render current until something newer begins", () => {
    const gate = createLatestGate();
    const token = gate.begin();
    expect(gate.isLatest(token)).toBe(true);
  });
});

// The hook's whole lifecycle, with timers, object URLs and the warning injected so Node can run it
// (Phase 5 review F1-F3).
describe("createGammaPipeline", () => {
  const flushPromises = () => new Promise<void>((r) => setTimeout(r, 0));

  function harness({ fail = false, deferred = false } = {}) {
    const timers: { fn: () => void; ms: number; cancelled: boolean }[] = [];
    const published: (PublishedRender | null)[] = [];
    const minted: Blob[] = [];
    const revoked: string[] = [];
    const warnings: string[] = [];
    const renders: number[] = [];
    const pending: ((o: GammaOutcome) => void)[] = [];
    const outcomeFor = (raw: RawCloudResult, gamma: number): GammaOutcome =>
      fail
        ? { blob: raw.blob, processed: false, fallbackReason: "gamma render failed: test" }
        : { blob: new Blob([String(gamma)], { type: "image/jpeg" }), processed: true, fallbackReason: null };
    const pipeline = createGammaPipeline({
      debounceMs: 350,
      render: (raw, gamma) => {
        renders.push(gamma);
        if (deferred)
          return new Promise<GammaOutcome>((r) => {
            pending.push(() => {
              r(outcomeFor(raw, gamma));
            });
          });
        return Promise.resolve(outcomeFor(raw, gamma));
      },
      publish: (p) => published.push(p),
      schedule: (fn, ms) => {
        const t = { fn, ms, cancelled: false };
        timers.push(t);
        return () => {
          t.cancelled = true;
        };
      },
      createUrl: (b) => {
        minted.push(b);
        return `blob:test/${String(minted.length)}`;
      },
      revokeUrl: (u) => revoked.push(u),
      onFallback: (_raw, reason) => warnings.push(reason),
    });
    const runTimers = async () => {
      for (const t of timers.splice(0)) if (!t.cancelled) t.fn();
      await flushPromises();
    };
    return { pipeline, timers, published, minted, revoked, warnings, renders, pending, runTimers };
  }
  const result = (): RawCloudResult => ({
    blob: new Blob([new Uint8Array([137, 80])], { type: "image/png" }),
    width: 4,
    height: 3,
  });

  it("renders a new result at once, at the gamma the slider shows now (F1)", async () => {
    const h = harness();
    const raw = result();
    h.pipeline.request(raw, 1.8);
    expect(h.timers.map((t) => t.ms)).toEqual([0]);
    await h.runTimers();
    expect(h.renders).toEqual([1.8]);
    expect(h.published.at(-1)).toMatchObject({ forBlob: raw.blob, forGamma: 1.8, afterUrl: "blob:test/1" });
  });

  it("debounces a re-tune, renders only the last of several moves and revokes the prior URL", async () => {
    const h = harness();
    const raw = result();
    h.pipeline.request(raw, 1.8);
    await h.runTimers();
    h.pipeline.request(raw, 1.3);
    h.pipeline.request(raw, 1.5);
    h.pipeline.request(raw, 1.6);
    expect(h.timers.map((t) => t.ms)).toEqual([350, 350, 350]);
    await h.runTimers();
    expect(h.renders).toEqual([1.8, 1.6]);
    expect(h.published.at(-1)).toMatchObject({ forGamma: 1.6, afterUrl: "blob:test/2" });
    expect(h.revoked).toEqual(["blob:test/1"]);
  });

  it("publishes only the newer of two renders that resolve out of order", async () => {
    const h = harness({ deferred: true });
    const raw = result();
    h.pipeline.request(raw, 1.2);
    await h.runTimers();
    h.pipeline.request(raw, 1.7);
    await h.runTimers();
    expect(h.pending).toHaveLength(2);
    h.pending[1]({ blob: new Blob(["1.7"], { type: "image/jpeg" }), processed: true, fallbackReason: null });
    h.pending[0]({ blob: new Blob(["1.2"], { type: "image/jpeg" }), processed: true, fallbackReason: null });
    await flushPromises();
    expect(h.published.filter((p) => p !== null).map((p) => p.forGamma)).toEqual([1.7]);
  });

  it("drops a render in flight as soon as the slider moves again, keeping the shown image (F5)", async () => {
    const h = harness({ deferred: true });
    const raw = result();
    const ignored: GammaOutcome = { blob: raw.blob, processed: true, fallbackReason: null };
    h.pipeline.request(raw, 1.0);
    await h.runTimers();
    h.pending[0](ignored);
    await flushPromises();
    h.pipeline.request(raw, 1.2);
    await h.runTimers();
    h.pipeline.request(raw, 1.8);
    // The 1.2 render finishes while 1.8 waits out the debounce: it must never show or download.
    h.pending[1](ignored);
    await flushPromises();
    expect(h.published.map((p) => p?.forGamma)).toEqual([1.0]);
    await h.runTimers();
    h.pending[2](ignored);
    await flushPromises();
    expect(h.published.map((p) => p?.forGamma)).toEqual([1.0, 1.8]);
    expect(h.minted).toHaveLength(2);
  });

  it("shows a fallback from the cached raw PNG through its own object URL, never the signed URL (F2)", async () => {
    const h = harness({ fail: true });
    const raw = result();
    h.pipeline.request(raw, 1.5);
    await h.runTimers();
    expect(h.minted).toEqual([raw.blob]);
    expect(h.published.at(-1)).toMatchObject({
      afterUrl: "blob:test/1",
      blob: raw.blob,
      fallbackReason: "gamma render failed: test",
    });
  });

  it("warns once per result, not once per slider move", async () => {
    const h = harness({ fail: true });
    const raw = result();
    h.pipeline.request(raw, 1.5);
    await h.runTimers();
    h.pipeline.request(raw, 1.2);
    await h.runTimers();
    expect(h.warnings).toEqual(["gamma render failed: test"]);
    h.pipeline.request(result(), 1.2);
    await h.runTimers();
    expect(h.warnings).toHaveLength(2);
  });

  it("on discard drops the payload, revokes the shown URL and never publishes a pending render (F3)", async () => {
    const h = harness();
    const raw = result();
    h.pipeline.request(raw, 1.8);
    await h.runTimers();
    h.pipeline.request(raw, 1.2);
    h.pipeline.discard();
    expect(h.published.at(-1)).toBeNull();
    expect(h.revoked).toEqual(["blob:test/1"]);
    await h.runTimers();
    expect(h.published.at(-1)).toBeNull();
    expect(h.renders).toEqual([1.8]);
  });

  it("renders the same result at once again after a discard (engine switched away and back)", async () => {
    const h = harness();
    const raw = result();
    h.pipeline.request(raw, 1.8);
    await h.runTimers();
    h.pipeline.discard();
    h.pipeline.request(raw, 1.4);
    expect(h.timers.at(-1)?.ms).toBe(0);
    await h.runTimers();
    expect(h.published.at(-1)).toMatchObject({ forBlob: raw.blob, forGamma: 1.4 });
  });
});
