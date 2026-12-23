import { describe, expect, it } from "vitest";
import { sliderThumbLabel } from "@/lib/slider-thumb-label";

/**
 * Pins the per-thumb naming of `src/components/ui/slider.tsx` (change
 * `cloud-e2e-teardown-guards`, Phase 1; review F3 of `maxim-cloud-path` Phase 6).
 * Every thumb carries role="slider", so a shared or erased name leaves assistive
 * technology with two identical sliders, or two unnamed ones.
 */
describe("sliderThumbLabel", () => {
  it("keeps a single thumb's name exactly as the caller gives it", () => {
    expect(sliderThumbLabel("Brightness (gamma)", 0, 1)).toBe("Brightness (gamma)");
  });

  it("leaves a single unnamed thumb unnamed", () => {
    expect(sliderThumbLabel(undefined, 0, 1)).toBeUndefined();
  });

  it("names two thumbs minimum and maximum after the group", () => {
    expect(sliderThumbLabel("Range", 0, 2)).toBe("Range, minimum");
    expect(sliderThumbLabel("Range", 1, 2)).toBe("Range, maximum");
  });

  it("names three or more thumbs by position", () => {
    expect([0, 1, 2].map((i) => sliderThumbLabel("Stops", i, 3))).toEqual([
      "Stops, value 1 of 3",
      "Stops, value 2 of 3",
      "Stops, value 3 of 3",
    ]);
  });

  it("gives every thumb of a named multi-thumb slider a distinct name", () => {
    for (const count of [2, 3, 5]) {
      const names = Array.from({ length: count }, (_, i) => sliderThumbLabel("Range", i, count));
      expect(new Set(names).size).toBe(count);
    }
  });

  it("returns undefined for an unnamed multi-thumb slider, so the prop is omitted and Radix names the thumbs", () => {
    expect(sliderThumbLabel(undefined, 0, 2)).toBeUndefined();
    expect(sliderThumbLabel(undefined, 1, 2)).toBeUndefined();
    expect(sliderThumbLabel(undefined, 2, 3)).toBeUndefined();
  });
});
