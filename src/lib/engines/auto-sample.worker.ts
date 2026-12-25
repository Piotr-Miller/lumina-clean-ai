/**
 * The Auto sample worker (change `local-auto-deterministic-sample`): decodes the photo off the
 * main thread and runs {@link sampleExactLuma} on it, so a 24 MP photo's ~1 s of Lanczos never
 * blocks the page.
 *
 * The pixels are read as `readImageRgba` reads them on the page, which gave the same bytes in
 * Chromium on all eight tuning photos (`research.md`):
 * - `createImageBitmap` with `imageOrientation: "from-image"` applies the EXIF orientation, as an
 *   `<img>` does;
 * - each strip is drawn 1:1, smoothing off, onto an sRGB canvas filled white, so transparency
 *   composites onto white.
 *
 * Thin by design: the tested logic is `exact-sample.ts` and the request lifecycle is
 * `auto-sample.client.ts`. A failure replies with the error's class name only.
 */
import { EXACT_SAMPLE_STRIP_ROWS, sampleExactLuma } from "./exact-sample";
import type { AutoSampleReply, AutoSampleRequest, LumaStats } from "./types";

/** The part of a dedicated worker's global scope this file uses (the DOM lib types `self` as a window). */
interface WorkerScope {
  onmessage: ((event: MessageEvent<AutoSampleRequest>) => void) | null;
  postMessage(message: AutoSampleReply): void;
}

const scope = self as unknown as WorkerScope;

async function sampleFile(file: Blob): Promise<{ stats: LumaStats; width: number; height: number }> {
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  try {
    const { width, height } = bitmap;
    const stripRows = Math.min(EXACT_SAMPLE_STRIP_ROWS, height);
    const canvas = new OffscreenCanvas(width, stripRows);
    const ctx = canvas.getContext("2d", { colorSpace: "srgb", willReadFrequently: true });
    if (!ctx) throw new Error("OffscreenCanvas 2D context unavailable.");
    ctx.imageSmoothingEnabled = false;
    const stats = sampleExactLuma(
      width,
      height,
      (y, rows) => {
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, width, rows);
        ctx.drawImage(bitmap, 0, y, width, rows, 0, 0, width, rows);
        return ctx.getImageData(0, 0, width, rows).data;
      },
      stripRows,
    );
    return { stats, width, height };
  } finally {
    bitmap.close();
  }
}

scope.onmessage = (event) => {
  const { id, file } = event.data;
  sampleFile(file).then(
    (result) => {
      scope.postMessage({ id, ok: true, ...result });
    },
    (error: unknown) => {
      scope.postMessage({ id, ok: false, error: error instanceof Error ? error.name : "Error" });
    },
  );
};
