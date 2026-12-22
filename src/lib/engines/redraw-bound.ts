import { requestSize, type SunburstSizeRefusal } from "@/lib/services/sunburst-size";
import { MAXIM_MAX_LONG_EDGE } from "@/lib/services/maxim";

/**
 * The DOM-free arithmetic behind the Sunburst upload redraw (change
 * `gpt-image-26-sunburst-delivery`, Phase 4). Kept apart from the DOM-bound
 * `canvas-helpers.ts` so Vitest's `node` environment can pin it.
 */

/** The redraw's pixel bound: about 12 MP or less (owner decision 2026-12-04, round 2). */
export const SUNBURST_REDRAW_MAX_PIXELS = 12_000_000;
/** The redraw's JPEG quality. Its own constant: the shared `JPEG_QUALITY` (0.92) stays untouched. */
export const SUNBURST_REDRAW_JPEG_QUALITY = 0.95;

/**
 * A photo the browser refuses to send, with a message safe to show the user.
 * `submitCloudJob` shows this message instead of its generic preparation-failure copy.
 */
export class UploadRefusedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UploadRefusedError";
  }
}

export interface PixelSize {
  width: number;
  height: number;
}

/**
 * The largest size with the input's aspect ratio whose area is at most
 * `maxPixels`. An input already within the bound is returned unchanged; it is
 * never scaled up. Each side is at least 1 px.
 *
 * The short side is derived from the long side by rounding UP, so the redrawn
 * aspect (long/short) never exceeds the input's. Flooring both sides instead can
 * raise it: 9000×3000 (exactly 3.0, admissible) would become 5999×1999 (3.0015),
 * which the size rule refuses. Rounding up can push the area a pixel row over the
 * bound, so the long side is then shaved until it fits.
 */
export function fitWithinPixels(width: number, height: number, maxPixels: number): PixelSize {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    throw new RangeError(`fitWithinPixels: dimensions must be positive integers, got ${width}×${height}`);
  }
  if (width * height <= maxPixels) return { width, height };
  const longIn = Math.max(width, height);
  const shortIn = Math.min(width, height);
  const shortFor = (long: number) => Math.max(1, Math.ceil((long * shortIn) / longIn));
  let long = Math.max(1, Math.floor(longIn * Math.sqrt(maxPixels / (width * height))));
  while (long > 1 && long * shortFor(long) > maxPixels) long -= 1;
  const short = shortFor(long);
  return width >= height ? { width: long, height: short } : { width: short, height: long };
}

/**
 * What the browser does with a photo on the Sunburst path: the size it redraws
 * to, or why it refuses before admission. Check the original so rounding cannot
 * admit a photo over 3:1. Check the redraw with the same rule the Edge uses on
 * the uploaded JPEG so it can process the photo after claiming the job.
 */
export function sunburstUploadPlan(
  width: number,
  height: number,
  maxPixels: number = SUNBURST_REDRAW_MAX_PIXELS,
): { kind: "redraw"; size: PixelSize } | { kind: "refused"; reason: SunburstSizeRefusal } {
  const originalRequest = requestSize(width, height);
  if ("refused" in originalRequest) return { kind: "refused", reason: originalRequest.refused };
  const size = fitWithinPixels(width, height, maxPixels);
  const request = requestSize(size.width, size.height);
  if ("refused" in request) return { kind: "refused", reason: request.refused };
  return { kind: "redraw", size };
}

/**
 * The size the MAXIM upload is drawn at ("Bread's size", change `maxim-cloud-path`): the long
 * edge becomes `min(1536, source long edge)` and the aspect ratio is kept. The short side is
 * rounded UP from the long side, as in {@link fitWithinPixels}, so the drawn aspect (long/short)
 * never exceeds the source's. A photo within the bound is returned unchanged; it is never scaled
 * up. Each side is at least 1 px.
 */
export function maximUploadSize(width: number, height: number, maxLongEdge: number = MAXIM_MAX_LONG_EDGE): PixelSize {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    throw new RangeError(`maximUploadSize: dimensions must be positive integers, got ${width}×${height}`);
  }
  const longIn = Math.max(width, height);
  if (longIn <= maxLongEdge) return { width, height };
  const shortIn = Math.min(width, height);
  const short = Math.max(1, Math.ceil((maxLongEdge * shortIn) / longIn));
  return width >= height ? { width: maxLongEdge, height: short } : { width: short, height: maxLongEdge };
}
