import { describe, expect, it } from "vitest";
import {
  fitWithinPixels,
  SUNBURST_REDRAW_JPEG_QUALITY,
  SUNBURST_REDRAW_MAX_PIXELS,
  sunburstUploadPlan,
} from "@/lib/engines/redraw-bound";
import { JPEG_QUALITY } from "@/lib/engines/canvas-helpers";
import { requestSize } from "@/lib/services/sunburst-size";

/**
 * The Sunburst upload redraw's arithmetic (change `gpt-image-26-sunburst-delivery`,
 * Phase 4): the 12 MP bound, and the browser's pre-admission refusal agreeing
 * with the Edge's `requestSize`. The canvas draw itself is DOM-bound and is
 * proven in the browser (Phase 5's E2E spec).
 */

/** The seven frozen study vectors (research.md §2), as in `openai-images.test.ts`. */
const FROZEN: [number, number, number, number][] = [
  [3840, 2560, 2336, 1552],
  [3840, 2221, 2512, 1456],
  [4032, 3024, 2192, 1648],
  [3072, 4080, 1664, 2208],
  [4284, 5712, 1648, 2192],
  [5145, 3431, 2320, 1552],
  [6016, 4000, 2336, 1552],
];

/** Exact-half ties and small inputs: never refused, sent unscaled. */
const SMALL: [number, number, number, number][] = [
  [247, 230, 1984, 1840],
  [513, 360, 2272, 1600],
  [320, 240, 2192, 1648],
  [1, 1, 1920, 1920],
];

describe("fitWithinPixels", () => {
  it("keeps a photo of exactly 12,000,000 px unchanged", () => {
    expect(fitWithinPixels(4000, 3000, SUNBURST_REDRAW_MAX_PIXELS)).toEqual({ width: 4000, height: 3000 });
  });

  it("scales a photo of 12,000,001 px to within the bound", () => {
    // A 1-row strip is the one shape with exactly 12,000,001 px.
    const strip = fitWithinPixels(12_000_001, 1, SUNBURST_REDRAW_MAX_PIXELS);
    expect(strip.width * strip.height).toBeLessThanOrEqual(SUNBURST_REDRAW_MAX_PIXELS);
    expect(strip).not.toEqual({ width: 12_000_001, height: 1 });
    // A photo just over: 4001×3000 = 12,003,000 px.
    const photo = fitWithinPixels(4001, 3000, SUNBURST_REDRAW_MAX_PIXELS);
    expect(photo.width * photo.height).toBeLessThanOrEqual(SUNBURST_REDRAW_MAX_PIXELS);
    expect(photo.width).toBeLessThan(4001);
  });

  it("scales a 24 MP photo under the bound, preserving the aspect within 1 px", () => {
    for (const [w, h] of [
      [6016, 4000],
      [4000, 6016],
      [8000, 6000],
      [9000, 3000],
      [12_000, 4001],
    ]) {
      const out = fitWithinPixels(w, h, SUNBURST_REDRAW_MAX_PIXELS);
      expect(out.width * out.height, `${w}×${h}`).toBeLessThanOrEqual(SUNBURST_REDRAW_MAX_PIXELS);
      // Not needlessly small: one more pixel on either side would break the bound or the aspect.
      expect(out.width * out.height, `${w}×${h}`).toBeGreaterThan(SUNBURST_REDRAW_MAX_PIXELS * 0.999);
      expect(Math.abs(out.height - (h * out.width) / w), `${w}×${h}`).toBeLessThanOrEqual(1);
    }
  });

  it("stays within the bound when rounding the short side up pushes the area over (4001×3002)", () => {
    // The first fit, 3999×3000, is 12,003,000 px; the long side is shaved once.
    expect(fitWithinPixels(4001, 3002, SUNBURST_REDRAW_MAX_PIXELS)).toEqual({ width: 3998, height: 3000 });
  });

  it("never raises the aspect ratio, in either orientation", () => {
    for (let i = 0; i < 2000; i++) {
      const long = 3500 + ((i * 7919) % 12_000);
      const short = Math.max(1, Math.floor(long / (1 + ((i * 104_729) % 2001) / 1000)));
      for (const [w, h] of [
        [long, short],
        [short, long],
      ]) {
        const out = fitWithinPixels(w, h, SUNBURST_REDRAW_MAX_PIXELS);
        const aspectIn = Math.max(w, h) / Math.min(w, h);
        const aspectOut = Math.max(out.width, out.height) / Math.min(out.width, out.height);
        expect(aspectOut, `${w}×${h} → ${out.width}×${out.height}`).toBeLessThanOrEqual(aspectIn);
        expect(out.width * out.height, `${w}×${h}`).toBeLessThanOrEqual(SUNBURST_REDRAW_MAX_PIXELS);
        expect(w >= h, `${w}×${h} orientation`).toBe(out.width >= out.height);
      }
    }
  });

  it("never scales a small photo up", () => {
    expect(fitWithinPixels(320, 240, SUNBURST_REDRAW_MAX_PIXELS)).toEqual({ width: 320, height: 240 });
  });

  it("throws on non-positive or non-integer dimensions", () => {
    expect(() => fitWithinPixels(0, 10, SUNBURST_REDRAW_MAX_PIXELS)).toThrow(RangeError);
    expect(() => fitWithinPixels(10.5, 10, SUNBURST_REDRAW_MAX_PIXELS)).toThrow(RangeError);
  });
});

describe("sunburstUploadPlan — parity with the Edge's requestSize", () => {
  it("the frozen vectors are never refused, and their redrawn sizes request the study's size within one 16-px step", () => {
    // A photo over 12 MP is scaled, and integer rounding nudges its aspect, so the
    // Edge may land one step from the study's request for the ORIGINAL: 5145×3431
    // (17.7 MP) asks for 2336×1552, not 2320×1552. Browser and Edge still agree,
    // because both read the redrawn size; photos within 12 MP ask for exactly the study's size.
    for (const [w, h, ew, eh] of FROZEN) {
      const plan = sunburstUploadPlan(w, h);
      expect(plan.kind, `${w}×${h}`).toBe("redraw");
      if (plan.kind !== "redraw") continue;
      const edge = requestSize(plan.size.width, plan.size.height);
      expect("refused" in edge, `${w}×${h}`).toBe(false);
      if ("refused" in edge) continue;
      expect(Math.abs(edge.width - ew), `${w}×${h} width`).toBeLessThanOrEqual(16);
      expect(Math.abs(edge.height - eh), `${w}×${h} height`).toBeLessThanOrEqual(16);
      if (w * h <= SUNBURST_REDRAW_MAX_PIXELS) expect(edge, `${w}×${h}`).toEqual({ width: ew, height: eh });
    }
  });

  it("sends exact-half ties and small photos unscaled, and the Edge requests the study's sizes", () => {
    for (const [w, h, ew, eh] of SMALL) {
      const plan = sunburstUploadPlan(w, h);
      expect(plan, `${w}×${h}`).toEqual({ kind: "redraw", size: { width: w, height: h } });
      expect(requestSize(w, h), `${w}×${h}`).toEqual({ width: ew, height: eh });
    }
  });

  it("accepts an aspect of exactly 3.0 and refuses 3.001, both orientations", () => {
    // Within 12 MP, so nothing is scaled and the input's own aspect is decisive.
    expect(sunburstUploadPlan(3000, 1000).kind).toBe("redraw");
    expect(sunburstUploadPlan(1000, 3000).kind).toBe("redraw");
    expect(sunburstUploadPlan(3001, 1000)).toEqual({ kind: "refused", reason: "aspect" });
    expect(sunburstUploadPlan(1000, 3001)).toEqual({ kind: "refused", reason: "aspect" });
  });

  it("refuses a photo over 12 MP that is clearly too long (4:1)", () => {
    expect(sunburstUploadPlan(12_000, 3000)).toEqual({ kind: "refused", reason: "aspect" });
    expect(sunburstUploadPlan(3000, 12_000)).toEqual({ kind: "refused", reason: "aspect" });
  });

  it("keeps an exactly-3:1 panorama over 12 MP admissible (9000×3000, both orientations)", () => {
    // Flooring both sides would give 5999×1999 (3.0015), which the Edge refuses.
    for (const [w, h] of [
      [9000, 3000],
      [3000, 9000],
    ]) {
      const plan = sunburstUploadPlan(w, h);
      expect(plan.kind, `${w}×${h}`).toBe("redraw");
      if (plan.kind === "redraw") expect("refused" in requestSize(plan.size.width, plan.size.height)).toBe(false);
    }
  });

  it("admits a photo just over 3.0 whose redraw lands on 3.0, because the Edge would admit that redraw", () => {
    // 12001×4000 is 3.00025:1; its redraw is 6000×2000, exactly 3.0. Deciding on the
    // ORIGINAL size would refuse a photo the Edge accepts.
    const plan = sunburstUploadPlan(12_001, 4000);
    expect(plan).toEqual({ kind: "redraw", size: { width: 6000, height: 2000 } });
    expect("refused" in requestSize(6000, 2000)).toBe(false);
  });

  it("decides on the REDRAWN size, so it refuses exactly what the Edge would refuse after the claim", () => {
    for (const [w, h] of [
      [6000, 2000],
      [12_000, 4000],
      [12_003, 4001],
      [9001, 3000],
      [7000, 2333],
    ]) {
      const plan = sunburstUploadPlan(w, h);
      const size = plan.kind === "redraw" ? plan.size : fitWithinPixels(w, h, SUNBURST_REDRAW_MAX_PIXELS);
      const edge = requestSize(size.width, size.height);
      expect(plan.kind === "refused", `${w}×${h}`).toBe("refused" in edge);
    }
  });
});

describe("redraw quality", () => {
  it("uses its own 0.95, leaving the shared JPEG_QUALITY at 0.92", () => {
    expect(SUNBURST_REDRAW_JPEG_QUALITY).toBe(0.95);
    expect(JPEG_QUALITY).toBe(0.92);
  });
});
