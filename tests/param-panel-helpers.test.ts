/**
 * Pure parameter-panel helpers (S-12, Phase 2) — clamping, value formatting,
 * immutable override-set updates, and the Bread type guard. Node-environment
 * unit tests (no DOM).
 */
import { describe, expect, it } from "vitest";
import { PARAM_RANGES } from "@/lib/engines/auto-params";
import {
  clampParamValue,
  formatParamValue,
  isBreadParams,
  maximAutoStats,
  needsMaximSample,
  withOverride,
} from "@/components/enhance/param-panel-helpers";
import type { LumaStats } from "@/lib/engines/types";

describe("clampParamValue", () => {
  const range = { min: 1.0, max: 1.8 };

  it("clamps below min and above max", () => {
    expect(clampParamValue(0.5, range)).toBe(1.0);
    expect(clampParamValue(2.5, range)).toBe(1.8);
  });

  it("passes in-range values through", () => {
    expect(clampParamValue(1.4, range)).toBe(1.4);
    expect(clampParamValue(1.0, range)).toBe(1.0);
    expect(clampParamValue(1.8, range)).toBe(1.8);
  });

  it("falls back to min for non-finite input", () => {
    expect(clampParamValue(Number.NaN, range)).toBe(1.0);
    expect(clampParamValue(Number.POSITIVE_INFINITY, range)).toBe(1.0);
  });

  it("keeps every PARAM_RANGES default within its own bounds", () => {
    const ranges = [
      PARAM_RANGES.local.gamma,
      PARAM_RANGES.local.blur,
      PARAM_RANGES.cloud.gamma,
      PARAM_RANGES.cloud.strength,
    ];
    for (const r of ranges) {
      expect(clampParamValue(r.default, r)).toBe(r.default);
    }
  });
});

describe("formatParamValue", () => {
  it("uses 1 decimal for coarse steps (≥0.1) and 2 for fine steps", () => {
    expect(formatParamValue(1.2, 0.1)).toBe("1.2"); // blur
    expect(formatParamValue(1.05, 0.05)).toBe("1.05"); // gamma
    expect(formatParamValue(0.2, 0.05)).toBe("0.20"); // strength
  });
});

describe("withOverride", () => {
  it("returns a new set containing the key without mutating the input", () => {
    const prev = new Set<"gamma" | "blur">(["gamma"]);
    const next = withOverride(prev, "blur");
    expect(next).not.toBe(prev);
    expect([...next].sort()).toEqual(["blur", "gamma"]);
    expect([...prev]).toEqual(["gamma"]); // input untouched
  });

  it("is idempotent for an already-present key", () => {
    const prev = new Set<"gamma">(["gamma"]);
    expect([...withOverride(prev, "gamma")]).toEqual(["gamma"]);
  });
});

describe("isBreadParams", () => {
  it("distinguishes Bread params from Local params by the strength field", () => {
    expect(isBreadParams({ gamma: 1.2, strength: 0.2 })).toBe(true);
    expect(isBreadParams({ gamma: 1.5, blur: 1.2 })).toBe(false);
  });

  it("is false for MAXIM's gamma-only params, so the Provisional note never shows there (change maxim-cloud-path)", () => {
    expect(isBreadParams({ gamma: 1.4 })).toBe(false);
    expect(isBreadParams({ gamma: PARAM_RANGES.maxim.gamma.default })).toBe(false);
  });
});

describe("the MAXIM panel range", () => {
  it("is a single gamma slider", () => {
    expect(Object.keys(PARAM_RANGES.maxim)).toEqual(["gamma"]);
  });

  it("clamps and formats exactly as Local's gamma does", () => {
    for (const v of [0.5, 1.0, 1.37, 1.8, 2.4, Number.NaN]) {
      expect(clampParamValue(v, PARAM_RANGES.maxim.gamma)).toBe(clampParamValue(v, PARAM_RANGES.local.gamma));
    }
    expect(formatParamValue(1.35, PARAM_RANGES.maxim.gamma.step)).toBe("1.35");
  });
});

// Phase 4 review F1: the full-size MAXIM sample costs about a second, so only a visitor on the
// MAXIM path with the Cloud engine selected pays for it.
describe("needsMaximSample", () => {
  it("is true only on the MAXIM mode with the Cloud engine", () => {
    expect(needsMaximSample("maxim", "cloud")).toBe(true);
  });

  it("is false for Local, on every mode", () => {
    for (const mode of ["maxim", "bread", "generative", "unavailable"] as const) {
      expect(needsMaximSample(mode, "local")).toBe(false);
    }
  });

  it("is false for Cloud on every other mode", () => {
    for (const mode of ["bread", "generative", "unavailable"] as const) {
      expect(needsMaximSample(mode, "cloud")).toBe(false);
    }
  });
});

// Phase 4 review F2: MAXIM's Auto never shows a gamma computed for another photo, and a failed
// exact sample falls back to the canvas sample instead of keeping a stale value.
describe("maximAutoStats", () => {
  const lumaAt = (p50: number): LumaStats => ({
    mean: p50,
    p05: 0,
    p25: p50,
    p50,
    p75: p50,
    p95: 0.5,
    p99: 0.6,
    shadowRatio: 0.5,
    highlightRatio: 0,
    clipRatio: 0,
  });
  const canvas = lumaAt(0.1);
  const exact = lumaAt(0.12);

  it("uses the exact sample when it ran and succeeded for this photo", () => {
    expect(maximAutoStats({ url: "blob:a", stats: exact }, "blob:a", canvas)).toBe(exact);
  });

  it("falls back to the canvas sample before the exact one has run", () => {
    expect(maximAutoStats(null, "blob:a", canvas)).toBe(canvas);
  });

  it("falls back to the canvas sample when the exact sample failed", () => {
    expect(maximAutoStats({ url: "blob:a", stats: null }, "blob:a", canvas)).toBe(canvas);
  });

  it("never uses another photo's exact sample", () => {
    expect(maximAutoStats({ url: "blob:old", stats: exact }, "blob:new", canvas)).toBe(canvas);
  });
});
