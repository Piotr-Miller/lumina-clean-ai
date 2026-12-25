/**
 * Browser-only pixel sampler for the Auto-parameter engine (S-12).
 *
 * Thin DOM wrapper: downscales the decoded source into an offscreen canvas
 * (longest edge ≤ 512 px) and extracts pixels for the pure `computeLumaStats`
 * core. The MAXIM path samples through the Pillow-exact Lanczos port instead
 * (`sampleMaximLuma`). Deliberately trivial — all tested logic lives in `auto-params.ts`; this
 * file is the untested DOM seam (parity verified manually, see plan Phase 2).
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
 * Sample the source's luma distribution from a ≤512 px downscale.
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
 * The MAXIM path's Auto sample (change `maxim-cloud-path`, owner decision 2026-12-22): the
 * full-size decode read 1:1 in strips, downscaled to the same ≤ 512 px size
 * {@link sampleImageLuma} picks by the Pillow-exact Lanczos port, then {@link computeLumaStats}.
 * Deterministic where canvas scaling is not: canvas sampling put one tuning photo's Auto gamma on
 * the other side of the highlight guard. Local keeps {@link sampleImageLuma}.
 *
 * @throws Error if a 2D canvas context can't be created.
 */
export function sampleMaximLuma(img: HTMLImageElement): LumaStats {
  const source = readImageRgba(img);
  const size = autoSampleSize(source.width, source.height);
  return computeLumaStats(lanczosResize(source.data, source.width, source.height, size.width, size.height));
}
