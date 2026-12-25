/**
 * A DOM-free port of Pillow 12.3's 8-bit Lanczos resample (`src/libImaging/Resample.c`, with the
 * tall-image branch of `Image.resize`), for the MAXIM upload and its Auto sampler (change
 * `maxim-cloud-path`, owner decision 2026-12-22).
 *
 * The rated MAXIM inputs were made by `Image.resize(size, Image.LANCZOS)` with no `reducing_gap`.
 * Canvas `drawImage` scaling missed them on 8 of 8 photos, and a "close" resampler moved one
 * photo's Auto gamma across the highlight guard, so the contract is bit-exactness, not
 * similarity: `tests/lanczos.test.ts` compares against Pillow's own bytes.
 *
 * What must match Pillow, step for step:
 * - the coefficients: Lanczos a = 3, support scaled by the reduction factor, computed in doubles
 *   in Pillow's order, normalized per output pixel, then fixed-point with 22 fractional bits and
 *   Pillow's round-half-away-from-zero;
 * - two passes, horizontal then vertical, each clipping to 8 bits, so the vertical pass reads an
 *   8-bit intermediate; a pass whose axis keeps its size is skipped;
 * - an image more than 100 times taller than wide that shrinks vertically is resized vertically
 *   first (`Image.resize`).
 *
 * Input and output are RGBA, as `getImageData` and `putImageData` use them. Alpha is ignored on
 * input and written opaque, since the callers flatten onto white first; Pillow resizes these
 * images as RGB.
 *
 * {@link createLanczosDownscaler} is the same resample fed a strip of rows at a time (change
 * `local-auto-deterministic-sample`), so the Auto sampler never holds the full-size image. The
 * horizontal pass is row-independent and clips to an 8-bit intermediate, so running it strip by
 * strip gives the same bytes; the vertical pass then runs once over that intermediate.
 */

/** Pillow: 8 bits for the result, 2 for overflow, the rest for the fraction. */
const PRECISION_BITS = 32 - 8 - 2;
const ROUND_HALF = 1 << (PRECISION_BITS - 1);
const ONE = 1 << PRECISION_BITS;
/** Lanczos support (a = 3). */
const SUPPORT = 3.0;

function sinc(x: number): number {
  if (x === 0.0) return 1.0;
  const px = x * Math.PI;
  return Math.sin(px) / px;
}

function lanczos(x: number): number {
  // Truncated sinc, exactly as Pillow bounds it: [-3, 3).
  if (-3.0 <= x && x < 3.0) return sinc(x) * sinc(x / 3);
  return 0.0;
}

interface Coefficients {
  /** Coefficients per output pixel (a row of the kernel table). */
  ksize: number;
  /** Per output pixel: the first input index and the count of inputs used. */
  bounds: Int32Array;
  /** Fixed-point coefficients, `ksize` per output pixel. */
  kk: Int32Array;
}

/** Pillow's `precompute_coeffs` + `normalize_coeffs_8bpc` for the whole axis (box 0..inSize). */
function precomputeCoefficients(inSize: number, outSize: number): Coefficients {
  const scale = inSize / outSize;
  const filterscale = scale < 1.0 ? 1.0 : scale;
  const support = SUPPORT * filterscale;
  const ksize = Math.ceil(support) * 2 + 1;
  const prekk = new Float64Array(outSize * ksize);
  const bounds = new Int32Array(outSize * 2);
  const invFilterscale = 1.0 / filterscale;

  for (let xx = 0; xx < outSize; xx++) {
    const center = (xx + 0.5) * scale;
    let ww = 0.0;
    // C's (int) cast truncates toward zero.
    let xmin = Math.trunc(center - support + 0.5);
    if (xmin < 0) xmin = 0;
    let xmax = Math.trunc(center + support + 0.5);
    if (xmax > inSize) xmax = inSize;
    xmax -= xmin;
    const k = xx * ksize;
    for (let x = 0; x < xmax; x++) {
      const w = lanczos((x + xmin - center + 0.5) * invFilterscale);
      prekk[k + x] = w;
      ww += w;
    }
    if (ww !== 0.0) {
      for (let x = 0; x < xmax; x++) prekk[k + x] /= ww;
    }
    bounds[xx * 2] = xmin;
    bounds[xx * 2 + 1] = xmax;
  }

  const kk = new Int32Array(outSize * ksize);
  for (let i = 0; i < prekk.length; i++) {
    const v = prekk[i];
    kk[i] = v < 0 ? Math.trunc(-0.5 + v * ONE) : Math.trunc(0.5 + v * ONE);
  }
  return { ksize, bounds, kk };
}

/** Pillow's `clip8`: the accumulated sum, shifted back to 8 bits and clamped. */
function clip8(sum: number): number {
  const v = sum >> PRECISION_BITS;
  return v < 0 ? 0 : v > 255 ? 255 : v;
}

/**
 * Rows `offset .. offset + rows - 1` of `src` resampled horizontally to `outWidth`, written to
 * `out` from row `outRow` on (a new buffer of `rows` rows by default).
 */
function horizontalPass(
  src: ArrayLike<number>,
  width: number,
  outWidth: number,
  rows: number,
  offset: number,
  { ksize, bounds, kk }: Coefficients,
  out: Uint8ClampedArray<ArrayBuffer> = new Uint8ClampedArray(outWidth * rows * 4),
  outRow = 0,
): Uint8ClampedArray<ArrayBuffer> {
  for (let yy = 0; yy < rows; yy++) {
    const rowIn = (yy + offset) * width * 4;
    const rowOut = (yy + outRow) * outWidth * 4;
    for (let xx = 0; xx < outWidth; xx++) {
      const xmin = bounds[xx * 2];
      const xmax = bounds[xx * 2 + 1];
      const k = xx * ksize;
      let s0 = ROUND_HALF;
      let s1 = ROUND_HALF;
      let s2 = ROUND_HALF;
      for (let x = 0; x < xmax; x++) {
        const p = rowIn + (x + xmin) * 4;
        const c = kk[k + x];
        s0 += src[p] * c;
        s1 += src[p + 1] * c;
        s2 += src[p + 2] * c;
      }
      const o = rowOut + xx * 4;
      out[o] = clip8(s0);
      out[o + 1] = clip8(s1);
      out[o + 2] = clip8(s2);
      out[o + 3] = 255;
    }
  }
  return out;
}

/** `src` (width × any height) resampled vertically to `outHeight` rows. */
function verticalPass(
  src: ArrayLike<number>,
  width: number,
  outHeight: number,
  { ksize, bounds, kk }: Coefficients,
): Uint8ClampedArray<ArrayBuffer> {
  const out = new Uint8ClampedArray(width * outHeight * 4);
  const stride = width * 4;
  for (let yy = 0; yy < outHeight; yy++) {
    const k = yy * ksize;
    const ymin = bounds[yy * 2];
    const ymax = bounds[yy * 2 + 1];
    const rowOut = yy * stride;
    for (let xx = 0; xx < width; xx++) {
      let s0 = ROUND_HALF;
      let s1 = ROUND_HALF;
      let s2 = ROUND_HALF;
      for (let y = 0; y < ymax; y++) {
        const p = (y + ymin) * stride + xx * 4;
        const c = kk[k + y];
        s0 += src[p] * c;
        s1 += src[p + 1] * c;
        s2 += src[p + 2] * c;
      }
      const o = rowOut + xx * 4;
      out[o] = clip8(s0);
      out[o + 1] = clip8(s1);
      out[o + 2] = clip8(s2);
      out[o + 3] = 255;
    }
  }
  return out;
}

/** An opaque copy: Pillow's `ImagingCopy` when neither axis changes size. */
function opaqueCopy(src: ArrayLike<number>, pixels: number): Uint8ClampedArray<ArrayBuffer> {
  const out = new Uint8ClampedArray(pixels * 4);
  for (let i = 0; i < pixels * 4; i += 4) {
    out[i] = src[i];
    out[i + 1] = src[i + 1];
    out[i + 2] = src[i + 2];
    out[i + 3] = 255;
  }
  return out;
}

/** Pillow's `ImagingResampleInner` over the whole image. */
function resampleInner(
  src: ArrayLike<number>,
  width: number,
  height: number,
  outWidth: number,
  outHeight: number,
): Uint8ClampedArray<ArrayBuffer> {
  const needHorizontal = outWidth !== width;
  const needVertical = outHeight !== height;
  const vertical = precomputeCoefficients(height, outHeight);
  // The rows the vertical pass reads; the horizontal pass computes only these.
  const yboxFirst = vertical.bounds[0];
  const yboxLast = vertical.bounds[outHeight * 2 - 2] + vertical.bounds[outHeight * 2 - 1];

  let image: ArrayLike<number> = src;
  let imageWidth = width;
  if (needHorizontal) {
    for (let i = 0; i < outHeight; i++) vertical.bounds[i * 2] -= yboxFirst;
    image = horizontalPass(
      src,
      width,
      outWidth,
      yboxLast - yboxFirst,
      yboxFirst,
      precomputeCoefficients(width, outWidth),
    );
    imageWidth = outWidth;
  }
  if (needVertical) return verticalPass(image, imageWidth, outHeight, vertical);
  if (needHorizontal) return image as Uint8ClampedArray<ArrayBuffer>;
  return opaqueCopy(src, width * height);
}

function assertSize(name: string, value: number, caller = "lanczosResize"): void {
  if (!Number.isInteger(value) || value <= 0) {
    throw new RangeError(`${caller}: ${name} must be a positive integer, got ${String(value)}`);
  }
}

/** Image.resize's tall-image branch: over 100 times taller than wide, shrinking vertically. */
function isTallBranch(width: number, height: number, outHeight: number): boolean {
  return height > width * 100 && outHeight < height;
}

/**
 * Resize RGBA pixels as Pillow 12.3's `Image.resize((outWidth, outHeight), Image.LANCZOS)` does
 * an RGB image, byte for byte. Returns a new buffer with opaque alpha; the input is not changed.
 *
 * @throws RangeError on a non-positive or non-integer size, or a buffer of the wrong length.
 */
export function lanczosResize(
  rgba: ArrayLike<number>,
  width: number,
  height: number,
  outWidth: number,
  outHeight: number,
): Uint8ClampedArray<ArrayBuffer> {
  assertSize("width", width);
  assertSize("height", height);
  assertSize("outWidth", outWidth);
  assertSize("outHeight", outHeight);
  if (rgba.length !== width * height * 4) {
    throw new RangeError(
      `lanczosResize: expected ${String(width * height * 4)} bytes for ${String(width)}×${String(height)} RGBA, got ${String(rgba.length)}`,
    );
  }
  // Image.resize: an image over 100 times taller than wide that shrinks vertically is resized
  // vertically first, then horizontally, each through the same inner resample.
  if (isTallBranch(width, height, outHeight)) {
    const tall = resampleInner(rgba, width, height, width, outHeight);
    return resampleInner(tall, width, outHeight, outWidth, outHeight);
  }
  return resampleInner(rgba, width, height, outWidth, outHeight);
}

/** A {@link lanczosResize} fed rows top to bottom, a strip at a time. */
export interface LanczosDownscaler {
  /**
   * Add the next `rowCount` rows, RGBA, `width * rowCount * 4` values.
   *
   * @throws RangeError on a wrong strip length, a non-positive or non-integer `rowCount`, rows
   * past the image's height, or a push after {@link LanczosDownscaler.finish}.
   */
  push(rows: ArrayLike<number>, rowCount: number): void;
  /**
   * The resized image, byte for byte what {@link lanczosResize} returns for all the rows pushed.
   *
   * @throws RangeError when called before every row has arrived, or a second time.
   */
  finish(): Uint8ClampedArray<ArrayBuffer>;
}

/**
 * Start a strip-fed Lanczos resize of a `width × height` image to `outWidth × outHeight`.
 *
 * Memory: the horizontal pass's output (`outWidth` wide, every row), never the full-size input —
 * except in two cases that buffer the input whole. One is the tall branch (over 100:1), which
 * Pillow resizes vertically first. The other is a resize whose width does not change.
 *
 * @throws RangeError on a non-positive or non-integer size.
 */
export function createLanczosDownscaler(
  width: number,
  height: number,
  outWidth: number,
  outHeight: number,
): LanczosDownscaler {
  const caller = "createLanczosDownscaler";
  assertSize("width", width, caller);
  assertSize("height", height, caller);
  assertSize("outWidth", outWidth, caller);
  assertSize("outHeight", outHeight, caller);

  const tall = isTallBranch(width, height, outHeight);
  const needHorizontal = !tall && outWidth !== width;
  // Every input row is stored: on a whole-image resize the vertical pass's window starts at row 0
  // and ends at the last row (Pillow trims it only for a box, which this port never takes).
  const storedWidth = needHorizontal ? outWidth : width;
  const stored = new Uint8ClampedArray(storedWidth * height * 4);
  const horizontal = needHorizontal ? precomputeCoefficients(width, outWidth) : null;

  let nextRow = 0;
  let finished = false;

  return {
    push(rows, rowCount) {
      if (finished) throw new RangeError(`${caller}: push after finish`);
      assertSize("rowCount", rowCount, caller);
      if (nextRow + rowCount > height) {
        throw new RangeError(
          `${caller}: rows ${String(nextRow)}..${String(nextRow + rowCount - 1)} run past height ${String(height)}`,
        );
      }
      if (rows.length !== width * rowCount * 4) {
        throw new RangeError(
          `${caller}: expected ${String(width * rowCount * 4)} values for ${String(rowCount)} rows of ${String(width)} RGBA, got ${String(rows.length)}`,
        );
      }
      if (horizontal) {
        horizontalPass(rows, width, outWidth, rowCount, 0, horizontal, stored, nextRow);
      } else {
        // Copied as the passes read it: RGB kept, alpha opaque.
        const dst0 = nextRow * width * 4;
        for (let i = 0; i < rows.length; i += 4) {
          stored[dst0 + i] = rows[i];
          stored[dst0 + i + 1] = rows[i + 1];
          stored[dst0 + i + 2] = rows[i + 2];
          stored[dst0 + i + 3] = 255;
        }
      }
      nextRow += rowCount;
    },

    finish() {
      if (finished) throw new RangeError(`${caller}: finish called twice`);
      if (nextRow !== height) {
        throw new RangeError(`${caller}: finish after ${String(nextRow)} of ${String(height)} rows`);
      }
      finished = true;
      if (tall) return lanczosResize(stored, width, height, outWidth, outHeight);
      if (outHeight === height) return stored;
      return verticalPass(stored, storedWidth, outHeight, precomputeCoefficients(height, outHeight));
    },
  };
}
