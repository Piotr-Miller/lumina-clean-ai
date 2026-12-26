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
  waitsForAutoSample,
  withAutoKeepingOverrides,
  withOverride,
  type AutoSampleStatus,
} from "@/components/enhance/param-panel-helpers";
import type { BreadParams, EngineId } from "@/lib/engines/types";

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

// plan.md Definitions, "Enhance waits for Auto" (change `local-auto-deterministic-sample`).
describe("waitsForAutoSample", () => {
  const base = {
    autoOn: true,
    status: "analyzing" as AutoSampleStatus,
    engine: "local" as EngineId,
    isSunburst: false,
  };

  it("waits while Auto is on and the sample has not landed: Local, Bread and MAXIM", () => {
    expect(waitsForAutoSample(base)).toBe(true);
    expect(waitsForAutoSample({ ...base, engine: "cloud" })).toBe(true);
  });

  it("never waits with Auto off, even mid-analysis", () => {
    expect(waitsForAutoSample({ ...base, autoOn: false })).toBe(false);
    expect(waitsForAutoSample({ ...base, autoOn: false, engine: "cloud" })).toBe(false);
  });

  it("stops waiting once the sample landed, and has nothing to wait for without a photo", () => {
    for (const status of ["ready", "idle"] as const) {
      expect(waitsForAutoSample({ ...base, status })).toBe(false);
      expect(waitsForAutoSample({ ...base, status, engine: "cloud" })).toBe(false);
    }
  });

  it("never holds Sunburst, which takes no parameters", () => {
    expect(waitsForAutoSample({ ...base, engine: "cloud", isSunburst: true })).toBe(false);
  });

  it("still holds Local's Enhance when the active Cloud path is Sunburst", () => {
    expect(waitsForAutoSample({ ...base, engine: "local", isSunburst: true })).toBe(true);
  });
});

describe("withAutoKeepingOverrides", () => {
  it("takes Auto's values when nothing was set by hand", () => {
    const rec = { gamma: 1.4, blur: 0.8 };
    expect(withAutoKeepingOverrides(rec, { gamma: 1.0, blur: 0.5 }, new Set())).toEqual(rec);
  });

  it("keeps a value set by hand while the sample ran, and takes Auto's for the rest", () => {
    expect(withAutoKeepingOverrides({ gamma: 1.4, blur: 0.8 }, { gamma: 1.2, blur: 0.5 }, new Set(["gamma"]))).toEqual({
      gamma: 1.2,
      blur: 0.8,
    });
  });

  it("keeps Bread's provisional flag from Auto and ignores another engine's keys", () => {
    const rec: BreadParams = { gamma: 1.3, strength: 0.1, provisional: true };
    expect(withAutoKeepingOverrides(rec, { gamma: 1.0, strength: 0.15 }, new Set(["strength", "blur"]))).toStrictEqual({
      gamma: 1.3,
      strength: 0.15,
      provisional: true,
    });
  });

  it("returns a new object and leaves its inputs alone", () => {
    const rec = { gamma: 1.4 };
    const current = { gamma: 1.1 };
    const next = withAutoKeepingOverrides(rec, current, new Set(["gamma"]));
    expect(next).not.toBe(rec);
    expect(rec).toEqual({ gamma: 1.4 });
    expect(current).toEqual({ gamma: 1.1 });
  });
});
