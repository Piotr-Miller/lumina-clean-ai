/**
 * Browser-only pixel samplers for the Auto-parameter engine (S-12).
 *
 * Auto's sample is taken in a Web Worker (`auto-sample.worker.ts`, change
 * `local-auto-deterministic-sample`): the decoded pixels read 1:1 in strips and downscaled by the
 * Pillow-exact Lanczos port, so Chromium and Firefox give the same Auto on an sRGB display. The
 * two samplers here run on the page:
 *
 * - {@link sampleImageLuma} is the fallback, used when the worker cannot start, fails or times out.
 * - {@link sampleMaximLuma} is the same exact sample on the main thread. The app no longer calls
 *   it; `scripts/spikes/maxim-client-parity.ts --app` still measures it for `maxim-cloud-path`.
 *
 * Both are thin DOM seams over the pure, tested `computeLumaStats` (`auto-params.ts`).
 */
import { autoSampleSize, computeLumaStats } from "./auto-params";
import { readImageRgba } from "./canvas-helpers";
import { lanczosResize } from "./lanczos";
import type { LumaStats } from "./types";

function sourceDimensions(source: HTMLImageElement | ImageBitmap): { width: number; height: number } {
  if (source instanceof HTMLImageElement) {
    return { width: source.naturalWidth, height: source.naturalHeight };
  }
  return { width: source.width, height: source.height };
}

/**
 * Auto's fallback sample: the browser's own canvas downscale to ≤ 512 px. Its pixels depend on
 * the browser's resampler and colour management, so on a photo near the highlight guard Auto can
 * differ by browser; the worker's exact sample does not.
 *
 * @throws Error if a 2D canvas context can't be created.
 */
export function sampleImageLuma(source: HTMLImageElement | ImageBitmap): LumaStats {
  const { width, height } = sourceDimensions(source);
  const { width: w, height: h } = autoSampleSize(width, height);

  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("Your browser could not create a canvas to analyze the image.");
  }
  ctx.drawImage(source, 0, 0, w, h);
  const { data } = ctx.getImageData(0, 0, w, h);
  return computeLumaStats(data);
}

/**
 * The exact sample on the main thread, as `maxim-cloud-path` first shipped it (owner decision
 * 2026-12-22): the full-size decode read 1:1 in strips, downscaled to the same ≤ 512 px size by
 * the Pillow-exact Lanczos port, then {@link computeLumaStats}. The worker now takes this sample
 * for every engine and gives the same stats; this copy stays only for the parity spike.
 *
 * @throws Error if a 2D canvas context can't be created.
 */
export function sampleMaximLuma(img: HTMLImageElement): LumaStats {
  const source = readImageRgba(img);
  const size = autoSampleSize(source.width, source.height);
  return computeLumaStats(lanczosResize(source.data, source.width, source.height, size.width, size.height));
}
