/**
 * Shared DOM Canvas encode helpers for the Local engine, the cloud-result
 * chroma post-pass and the Cloud upload's RGBA / orientation redraws, the
 * Sunburst JPEG redraw and the MAXIM PNG redraw.
 *
 * DOM-dependent (`canvas.toBlob`), so it deliberately lives **separately** from
 * the DOM-free `image-helpers.ts` (which is unit-tested under vitest's `node`
 * env and must stay importable there). Its job is to single-source the JPEG
 * re-encode quality so the two Canvas paths can't silently drift apart.
 */

import { STRINGS } from "@/lib/enhance-strings";
import { lanczosResize } from "@/lib/engines/lanczos";
import { maximUploadSize, sunburstUploadPlan, UploadRefusedError, type PixelSize } from "@/lib/engines/redraw-bound";

/** JPEG re-encode quality shared by the Local engine and the chroma post-pass. */
export const JPEG_QUALITY = 0.92;

/**
 * Promisified `canvas.toBlob`, rejecting if the codec returns null. `quality`
 * is forwarded verbatim (the browser ignores it for non-lossy MIME types).
 */
export function canvasToBlob(canvas: HTMLCanvasElement, mimeType: string, quality?: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) {
          resolve(blob);
        } else {
          reject(new Error("Canvas could not encode the image."));
        }
      },
      mimeType,
      quality,
    );
  });
}

/** Decode an object URL into a loaded image (rejects on bad data). The caller owns the URL. */
export function decodeImageUrl(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      resolve(img);
    };
    img.onerror = () => {
      reject(new Error("Image failed to decode."));
    };
    img.src = url;
  });
}

/** Decode a File's bytes into a loaded image via a transient object URL. */
function decodeFile(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("Image failed to decode."));
    };
    img.src = url;
  });
}

/**
 * Decode → canvas → JPEG core shared by {@link flattenToRgbJpeg} and
 * {@link redrawUprightJpeg}. The canvas takes the decoded (display) dimensions
 * and `drawImage` applies any EXIF orientation, so the output is upright; the
 * JPEG encoder writes no orientation tag. Pre-fills opaque white BEFORE
 * `drawImage` so transparent pixels composite onto white (JPEG has no alpha
 * channel); an opaque source covers the fill entirely. The output name swaps
 * the extension to `.jpg` so the upload carries an honest MIME/extension pair.
 */
async function redrawToJpeg(file: File): Promise<File> {
  const img = await decodeFile(file);
  const canvas = document.createElement("canvas");
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("Canvas 2D context unavailable.");
  }
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, 0, 0);
  const blob = await canvasToBlob(canvas, "image/jpeg", JPEG_QUALITY);
  const base = file.name.replace(/\.[^./\\]+$/, "");
  return new File([blob], `${base || "photo"}.jpg`, { type: "image/jpeg" });
}

/**
 * The Sunburst upload redraw (change `gpt-image-26-sunburst-delivery`): EVERY
 * photo is redrawn to an upright, EXIF-free sRGB JPEG, so no EXIF or GPS data
 * leaves the browser. Scales down to at most `maxPixels` (aspect kept), draws
 * onto a white fill (alpha flattened, so the Bread-only Convert-to-RGB recovery
 * can never be needed on this path) and encodes at `quality`, its own constant —
 * the shared {@link JPEG_QUALITY} is not used.
 *
 * Checks both the original and the planned redraw before drawing. An aspect
 * over 3:1 raises an {@link UploadRefusedError} naming the reason. Small photos
 * are accepted when their aspect fits.
 * Rejects on a decode, 2D-context or encode failure; the caller must not fall
 * back to the original bytes.
 */
export async function redrawToSrgbJpeg(
  file: File,
  { maxPixels, quality }: { maxPixels: number; quality: number },
): Promise<File> {
  const img = await decodeFile(file);
  const plan = sunburstUploadPlan(img.naturalWidth, img.naturalHeight, maxPixels);
  if (plan.kind === "refused") {
    throw new UploadRefusedError(STRINGS.uploadErrors.sunburstRefused[plan.reason]);
  }
  const canvas = document.createElement("canvas");
  canvas.width = plan.size.width;
  canvas.height = plan.size.height;
  const ctx = canvas.getContext("2d", { colorSpace: "srgb" });
  if (!ctx) {
    throw new Error("Canvas 2D context unavailable.");
  }
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  const blob = await canvasToBlob(canvas, "image/jpeg", quality);
  const base = file.name.replace(/\.[^./\\]+$/, "");
  return new File([blob], `${base || "photo"}.jpg`, { type: "image/jpeg" });
}

/** Rows per strip in {@link readImageRgba}: a strip canvas stays far under iOS Safari's 16.7 MP cap. */
const READ_STRIP_ROWS = 512;

/** Decoded pixels at the image's own size: RGBA, row-major. */
export interface RgbaImage {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

/**
 * Read a decoded image's pixels 1:1, with no scaling anywhere (change `maxim-cloud-path`,
 * owner decision 2026-12-22). Each strip of at most {@link READ_STRIP_ROWS} rows is drawn at its
 * own size onto an sRGB canvas filled white, so transparency composites onto white, and read back
 * with `getImageData`. `drawImage` applies the EXIF orientation, so the pixels are upright, at the
 * decoded (display) size. No canvas grows past the strip, whatever the photo's size.
 *
 * @throws Error if a 2D context can't be created.
 */
export function readImageRgba(img: HTMLImageElement): RgbaImage {
  const width = img.naturalWidth;
  const height = img.naturalHeight;
  const strip = Math.min(READ_STRIP_ROWS, height);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = strip;
  const ctx = canvas.getContext("2d", { colorSpace: "srgb", willReadFrequently: true });
  if (!ctx) {
    throw new Error("Canvas 2D context unavailable.");
  }
  ctx.imageSmoothingEnabled = false;
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += strip) {
    const rows = Math.min(strip, height - y);
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, width, rows);
    ctx.drawImage(img, 0, y, width, rows, 0, 0, width, rows);
    data.set(ctx.getImageData(0, 0, width, rows).data, y * width * 4);
  }
  return { data, width, height };
}

/**
 * The MAXIM upload's pixels as a PNG (change `maxim-cloud-path`): the full-size 1:1 read,
 * downscaled to `size` by the Pillow-exact Lanczos port, put on a canvas of that size and encoded
 * as `image/png`. The canvas never scales; no EXIF, GPS or other metadata is written.
 *
 * @throws Error if a 2D context can't be created or the PNG can't be encoded.
 */
export async function drawMaximPng(img: HTMLImageElement, size: PixelSize): Promise<Blob> {
  const source = readImageRgba(img);
  const pixels = lanczosResize(source.data, source.width, source.height, size.width, size.height);
  const canvas = document.createElement("canvas");
  canvas.width = size.width;
  canvas.height = size.height;
  const ctx = canvas.getContext("2d", { colorSpace: "srgb" });
  if (!ctx) {
    throw new Error("Canvas 2D context unavailable.");
  }
  ctx.putImageData(new ImageData(pixels, size.width, size.height), 0, 0);
  return canvasToBlob(canvas, "image/png");
}

/**
 * The MAXIM path's upload redraw (change `maxim-cloud-path`): EVERY photo is decoded upright and
 * redrawn by {@link drawMaximPng} at {@link maximUploadSize} (Bread's size: a long edge of at most
 * 1536 px), so the photo leaves the browser as a metadata-free PNG, alpha flattened onto white.
 * Named `<base>.png`. Rejects on a decode, 2D-context or encode failure; the caller must not fall
 * back to the original bytes.
 */
export async function redrawToMaximPng(file: File): Promise<File> {
  const img = await decodeFile(file);
  const blob = await drawMaximPng(img, maximUploadSize(img.naturalWidth, img.naturalHeight));
  const base = file.name.replace(/\.[^./\\]+$/, "");
  return new File([blob], `${base || "photo"}.png`, { type: "image/png" });
}

/**
 * Flatten a (possibly alpha) image File to an opaque RGB JPEG File — the reactive
 * recovery for the RGBA/torch failure (Bread requires a 3-channel input; an alpha
 * PNG is 4-channel). Re-encodes at the shared {@link JPEG_QUALITY}.
 */
export function flattenToRgbJpeg(file: File): Promise<File> {
  return redrawToJpeg(file);
}

/**
 * Redraw an EXIF-oriented JPEG (tag 2–8) as an upright, tagless JPEG File, so
 * the Cloud model receives the pixels the BEFORE pane shows — Bread ignores the
 * tag. Rejects on a decode, 2D-context or encode failure (an over-limit canvas
 * surfaces as one of the last two); the caller must not fall back to the
 * original bytes.
 */
export function redrawUprightJpeg(file: File): Promise<File> {
  return redrawToJpeg(file);
}
