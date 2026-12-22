/**
 * The MAXIM result in the browser (change `maxim-cloud-path`, Phase 5): the rated recipe's gamma
 * LUT applied to MAXIM's raw output, re-applied when the slider moves, never with a request.
 *
 * Split like `cloud-result-postprocess.client.ts`, so the decisions are Node-unit-testable while
 * the pixel work stays browser-only:
 *
 *  - {@link processGammaResult} — the Canvas adapter. Decodes the raw MAXIM PNG once per `Blob`
 *    (cached, so a slider move never re-fetches or re-decodes), applies the LUT to a COPY of the
 *    cached pixels, and encodes JPEG q0.92. Touches the DOM only when called.
 *  - {@link renderGammaResult} — the never-throwing orchestrator. A processor failure yields the
 *    raw MAXIM blob and a bounded, URL-free reason: the denoised photo without brightening, never
 *    a failed job.
 *  - {@link createLatestGate} — latest-wins for out-of-order renders (a slider moved during a
 *    render, or Start over mid-render): only the newest render may publish.
 *
 * Kept free of `astro:env` and Supabase imports so it loads under Vitest's Node environment
 * (`tests/cloud-gamma.test.ts`).
 */
import { applyGammaLut, buildGammaLut } from "@/lib/engines/image-helpers";
import { canvasToBlob, JPEG_QUALITY } from "@/lib/engines/canvas-helpers";

/** MAXIM's raw output as `useCloudJob` delivers it: the PNG bytes and their decoded size. */
export interface RawCloudResult {
  blob: Blob;
  width: number;
  height: number;
}

/** Renders `raw` at `gamma` to an encoded image. The real one is {@link processGammaResult}. */
export type GammaProcessor = (raw: RawCloudResult, gamma: number) => Promise<Blob>;

export interface GammaOutcome {
  /** The blob to show and download: the gamma JPEG, or the raw MAXIM PNG on fallback. */
  blob: Blob;
  /** True only when `blob` is the gamma JPEG. */
  processed: boolean;
  /** Non-null when the raw output was kept: bounded and URL-free, safe to log. */
  fallbackReason: string | null;
}

/** Longest fallback reason we log; the error text past it is dropped. */
const MAX_REASON_LENGTH = 160;

/**
 * A scrub-safe reason for a failed gamma render: the error's text with every URL (signed storage
 * URLs carry a token) replaced by `<url>`, whitespace collapsed, and cut to 160 characters.
 */
export function gammaFallbackReason(err: unknown): string {
  const text = err instanceof Error ? `${err.name}: ${err.message}` : "unknown error";
  const clean = text
    .replace(/\b(?:https?|blob|data|file):\S*/gi, "<url>")
    .replace(/\s+/g, " ")
    .trim();
  const reason = `gamma render failed: ${clean}`;
  return reason.length > MAX_REASON_LENGTH ? `${reason.slice(0, MAX_REASON_LENGTH - 1)}…` : reason;
}

/**
 * Render MAXIM's raw output at `gamma`. Never throws: success → the gamma JPEG; any failure →
 * the raw MAXIM blob and a bounded reason (plan.md Definitions, "MAXIM result").
 */
export async function renderGammaResult({
  raw,
  gamma,
  processor = processGammaResult,
}: {
  raw: RawCloudResult;
  gamma: number;
  processor?: GammaProcessor;
}): Promise<GammaOutcome> {
  try {
    const blob = await processor(raw, gamma);
    return { blob, processed: true, fallbackReason: null };
  } catch (err) {
    return { blob: raw.blob, processed: false, fallbackReason: gammaFallbackReason(err) };
  }
}

/**
 * Latest-wins for renders that may resolve out of order. `begin()` hands out a token, `cancel()`
 * makes every token handed out so far stale, and only the newest token is ever current.
 */
export function createLatestGate(): { begin: () => number; cancel: () => void; isLatest: (token: number) => boolean } {
  let latest = 0;
  return {
    begin: () => ++latest,
    cancel: () => {
      latest++;
    },
    isLatest: (token) => token === latest,
  };
}

/** One decode per raw result: a slider move re-uses the pixels, never re-decodes (≈ 7 MB at 1536 × 1152). */
const decodedPixels = new WeakMap<Blob, Promise<ImageData>>();

function decodeOnce(raw: RawCloudResult): Promise<ImageData> {
  let pixels = decodedPixels.get(raw.blob);
  if (!pixels) {
    pixels = (async () => {
      const bitmap = await createImageBitmap(raw.blob);
      try {
        const canvas = document.createElement("canvas");
        canvas.width = raw.width;
        canvas.height = raw.height;
        const ctx = canvas.getContext("2d", { colorSpace: "srgb", willReadFrequently: true });
        if (!ctx) throw new Error("Browser could not create a canvas to read the result.");
        ctx.drawImage(bitmap, 0, 0, raw.width, raw.height);
        return ctx.getImageData(0, 0, raw.width, raw.height, { colorSpace: "srgb" });
      } finally {
        bitmap.close();
      }
    })();
    // A failed decode is not cached, so a later render tries again.
    pixels.catch(() => decodedPixels.delete(raw.blob));
    decodedPixels.set(raw.blob, pixels);
  }
  return pixels;
}

/**
 * The real processor: the rated recipe's LUT (`buildGammaLut`, the same rule as
 * `maxim-denoise.py`'s `gamma_lut`) on a copy of the cached raw pixels, encoded JPEG q0.92.
 * γ = 1 still re-encodes, so the shown and downloaded result is always a JPEG.
 */
export async function processGammaResult(raw: RawCloudResult, gamma: number): Promise<Blob> {
  const source = await decodeOnce(raw);
  const pixels = applyGammaLut(source.data, buildGammaLut(gamma));
  const canvas = document.createElement("canvas");
  canvas.width = raw.width;
  canvas.height = raw.height;
  const ctx = canvas.getContext("2d", { colorSpace: "srgb" });
  if (!ctx) throw new Error("Browser could not create a canvas for the gamma result.");
  ctx.putImageData(new ImageData(pixels, raw.width, raw.height, { colorSpace: "srgb" }), 0, 0);
  return canvasToBlob(canvas, "image/jpeg", JPEG_QUALITY);
}
