import { describe, expect, it } from "vitest";
import {
  createLatestGate,
  gammaFallbackReason,
  renderGammaResult,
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
    expect(outcome.fallbackReason).not.toBeNull();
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

  it("keeps the latest render current until something newer begins", () => {
    const gate = createLatestGate();
    const token = gate.begin();
    expect(gate.isLatest(token)).toBe(true);
  });
});
