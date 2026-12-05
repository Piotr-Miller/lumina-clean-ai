/**
 * Shared DOM Canvas encode helpers for the Local engine, the cloud-result
 * chroma post-pass and the Cloud upload's RGBA / orientation redraws.
 *
 * DOM-dependent (`canvas.toBlob`), so it deliberately lives **separately** from
 * the DOM-free `image-helpers.ts` (which is unit-tested under vitest's `node`
 * env and must stay importable there). Its job is to single-source the JPEG
 * re-encode quality so the two Canvas paths can't silently drift apart.
 */

import { STRINGS } from "@/lib/enhance-strings";
import { sunburstUploadPlan, UploadRefusedError } from "@/lib/engines/redraw-bound";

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
 * Refuses, with an {@link UploadRefusedError} naming the reason, a photo the
 * Edge would refuse after the claim (aspect over 3.0); the check runs on the
 * redrawn size, before anything is drawn. Small photos are never refused.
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
