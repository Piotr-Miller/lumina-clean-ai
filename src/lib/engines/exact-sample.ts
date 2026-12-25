/**
 * The deterministic Auto sample (change `local-auto-deterministic-sample`): the full-size decode,
 * read a strip of rows at a time, downscaled to {@link autoSampleSize} by the Pillow-exact Lanczos
 * port and turned into {@link LumaStats}.
 *
 * Canvas `drawImage` scaling lets the browser pick the resampler, and on the tuning originals that
 * moved Local's Auto gamma across the highlight guard between Chromium and Firefox. This sample
 * depends only on the decoded pixels.
 *
 * DOM-free: the caller reads the strips (a worker from an `OffscreenCanvas`, a test from a
 * buffer), so this runs, and is tested, anywhere. It holds one strip and the ≤ 512-px-wide
 * intermediate, never the full-size image; `createLanczosDownscaler` names the exceptions.
 */
import { autoSampleSize, computeLumaStats } from "./auto-params";
import { createLanczosDownscaler } from "./lanczos";
import type { LumaStats } from "./types";

/** Rows per strip by default, the same as `readImageRgba`'s canvas reads. */
export const EXACT_SAMPLE_STRIP_ROWS = 512;

/**
 * Auto's luma stats for a `width × height` image whose pixels `readStrip(y, rows)` returns as RGBA
 * rows `y .. y + rows - 1`, flattened onto white. Strips are read top to bottom, each once, at
 * most `stripRows` rows tall. The result is the same for every strip height.
 *
 * @throws RangeError on a non-positive or non-integer size or strip height, or a strip of the
 * wrong length.
 */
export function sampleExactLuma(
  width: number,
  height: number,
  readStrip: (y: number, rows: number) => ArrayLike<number>,
  stripRows: number = EXACT_SAMPLE_STRIP_ROWS,
): LumaStats {
  if (!Number.isInteger(stripRows) || stripRows <= 0) {
    throw new RangeError(`sampleExactLuma: stripRows must be a positive integer, got ${String(stripRows)}`);
  }
  const size = autoSampleSize(width, height);
  const downscaler = createLanczosDownscaler(width, height, size.width, size.height);
  for (let y = 0; y < height; y += stripRows) {
    const rows = Math.min(stripRows, height - y);
    downscaler.push(readStrip(y, rows), rows);
  }
  return computeLumaStats(downscaler.finish());
}
