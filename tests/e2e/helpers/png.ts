/**
 * A minimal PNG decoder for E2E fixtures this repository generates (change
 * `local-auto-deterministic-sample`, Phase 4): 8-bit RGB or RGBA, not interlaced, any of the
 * five row filters. It exists so a spec can compute in Node what the browser decodes from the
 * same file, without depending on an image library the app does not itself declare.
 *
 * It refuses anything else by name, and it refuses a colour chunk (`iCCP`, `sRGB`, `gAMA`,
 * `cHRM`, `cICP`): with one, the browser may convert the pixels before the page reads them, and a
 * comparison with these raw bytes would no longer hold.
 */
import { inflateSync } from "node:zlib";

export interface DecodedPng {
  width: number;
  height: number;
  /** Row-major RGBA, 4 bytes per pixel; alpha 255 for an RGB file. */
  data: Uint8ClampedArray;
}

const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const COLOUR_CHUNKS = new Set(["iCCP", "sRGB", "gAMA", "cHRM", "cICP"]);

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  return pb <= pc ? b : c;
}

export function decodePngRgba(bytes: Uint8Array, name = "PNG"): DecodedPng {
  if (bytes.length < 8 || SIGNATURE.some((v, i) => bytes[i] !== v)) {
    throw new Error(`${name}: not a PNG (bad signature)`);
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let width = 0;
  let height = 0;
  let channels = 0;
  const idat: Uint8Array[] = [];
  for (let offset = 8; offset + 8 <= bytes.length;) {
    const length = view.getUint32(offset);
    const type = String.fromCharCode(...bytes.subarray(offset + 4, offset + 8));
    const body = bytes.subarray(offset + 8, offset + 8 + length);
    if (type === "IHDR") {
      width = view.getUint32(offset + 8);
      height = view.getUint32(offset + 12);
      const [bitDepth, colourType, , , interlace] = body.subarray(8, 13);
      if (bitDepth !== 8 || (colourType !== 2 && colourType !== 6) || interlace !== 0) {
        throw new Error(
          `${name}: unsupported PNG (bit depth ${String(bitDepth)}, colour type ${String(colourType)}, interlace ${String(interlace)}); this decoder reads 8-bit RGB or RGBA, not interlaced`,
        );
      }
      channels = colourType === 2 ? 3 : 4;
    } else if (COLOUR_CHUNKS.has(type)) {
      throw new Error(
        `${name}: carries a ${type} chunk; the browser may convert its colours, so it is not a valid fixture`,
      );
    } else if (type === "IDAT") {
      idat.push(body);
    } else if (type === "IEND") {
      break;
    }
    offset += 12 + length;
  }
  if (channels === 0 || width === 0 || height === 0) throw new Error(`${name}: no IHDR chunk`);

  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  if (raw.length !== height * (stride + 1)) {
    throw new Error(`${name}: expected ${String(height * (stride + 1))} inflated bytes, got ${String(raw.length)}`);
  }
  const rows = new Uint8Array(height * stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const src = y * (stride + 1) + 1;
    const out = y * stride;
    for (let i = 0; i < stride; i++) {
      const a = i >= channels ? rows[out + i - channels] : 0;
      const b = y > 0 ? rows[out + i - stride] : 0;
      const c = i >= channels && y > 0 ? rows[out + i - stride - channels] : 0;
      let predictor: number;
      if (filter === 0) predictor = 0;
      else if (filter === 1) predictor = a;
      else if (filter === 2) predictor = b;
      else if (filter === 3) predictor = (a + b) >> 1;
      else if (filter === 4) predictor = paeth(a, b, c);
      else throw new Error(`${name}: row ${String(y)} has unknown filter ${String(filter)}`);
      rows[out + i] = (raw[src + i] + predictor) & 0xff;
    }
  }

  const data = new Uint8ClampedArray(width * height * 4);
  for (let p = 0; p < width * height; p++) {
    data[p * 4] = rows[p * channels];
    data[p * 4 + 1] = rows[p * channels + 1];
    data[p * 4 + 2] = rows[p * channels + 2];
    data[p * 4 + 3] = channels === 4 ? rows[p * channels + 3] : 255;
  }
  return { width, height, data };
}
