/**
 * The GPT-Image-2.6 Sunburst request-size rule (change `gpt-image-26-sunburst-delivery`).
 *
 * A port of the study's `request_size` (`scripts/s19/run-candidate.py:117-132`,
 * config `scripts/gpt26/configs/gpt26-wider.json` `size_rule`): the largest
 * multiple-of-16 short edge whose aspect-rounded long edge fits within
 * {@link SUNBURST_MAX_EDGE} and whose area fits within {@link SUNBURST_MAX_PIXELS}.
 * No cropping. Python's `round` is round-half-to-even, so this uses
 * {@link roundHalfEven}, never `Math.round`.
 *
 * Only the input's ASPECT matters, never its size: 320×240 asks for 2192×1648
 * and 1×1 for 1920×1920, so a small photo comes back generatively upscaled to
 * about 3.6 MP (owner decision 2026-12-05, plan-review F2).
 *
 * ONE module, imported by both sides: the Edge provider
 * (`supabase/functions/enhance/openai-images.ts`) and, from Phase 4, the
 * browser's pre-admission refusal. The Edge refuses only AFTER the claim (the
 * job then counts), so the two rules must never differ — sharing the code is
 * what keeps them identical.
 *
 * Pure and env-free: safe under Vitest, Deno and the browser.
 */

/** OpenAI's non-experimental output limit, 2560×1440 (owner decision 2026-10-31). */
export const SUNBURST_MAX_PIXELS = 3_686_400;
/**
 * The study's floor. It cannot fire for an aspect of 3.0 or less (the first
 * fitting size is always far above it), so it survives only as a defensive branch.
 */
export const SUNBURST_MIN_PIXELS = 655_360;
export const SUNBURST_MAX_EDGE = 3840;
export const SUNBURST_SIZE_MULTIPLE = 16;
export const SUNBURST_MAX_ASPECT = 3.0;

export interface SunburstSize {
  width: number;
  height: number;
}

export type SunburstSizeRefusal = "too_small" | "aspect";

/** Python 3's `round(x)` for a float: an exact half rounds to the even neighbour. */
export function roundHalfEven(x: number): number {
  const floor = Math.floor(x);
  const diff = x - floor;
  if (diff > 0.5) return floor + 1;
  if (diff < 0.5) return floor;
  return floor % 2 === 0 ? floor : floor + 1;
}

/**
 * The size to request for an upright `width`×`height` input, or why none fits.
 * Non-positive or non-integer dimensions are a caller bug and throw.
 */
export function requestSize(width: number, height: number): SunburstSize | { refused: SunburstSizeRefusal } {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    throw new RangeError(`requestSize: dimensions must be positive integers, got ${width}×${height}`);
  }
  const m = SUNBURST_SIZE_MULTIPLE;
  const longIn = Math.max(width, height);
  const shortIn = Math.min(width, height);
  const aspect = longIn / shortIn;
  if (aspect > SUNBURST_MAX_ASPECT) return { refused: "aspect" };
  for (let short = Math.floor(SUNBURST_MAX_EDGE / m) * m; short > 0; short -= m) {
    // Same operation order as the Python (`short * aspect / m`), so ties land on the same float.
    const long = roundHalfEven((short * aspect) / m) * m;
    if (long <= SUNBURST_MAX_EDGE && long * short <= SUNBURST_MAX_PIXELS) {
      if (long * short < SUNBURST_MIN_PIXELS) return { refused: "too_small" };
      return width >= height ? { width: long, height: short } : { width: short, height: long };
    }
  }
  // Unreachable for aspect ≤ 3.0; the Python raises here too.
  return { refused: "too_small" };
}
