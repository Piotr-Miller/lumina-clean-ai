/**
 * Test-only builders of minimal JPEG and PNG headers for the Sunburst tests
 * (`openai-images.test.ts`, `start-core.test.ts`). Not imported by `index.ts`,
 * so it never reaches the deployed bundle. Only the bytes the header parsers
 * read are realistic; no image here decodes.
 */

/**
 * SOI, optionally an APP1 (EXIF) segment and a DHT, then a frame header
 * (SOF0 by default) declaring `width`×`height`, then SOS.
 */
export function jpegHeader(
  width: number,
  height: number,
  opts: { app1?: boolean; sof?: number; dhtFirst?: boolean } = {},
): Uint8Array {
  const out: number[] = [0xff, 0xd8];
  if (opts.app1) {
    const payload = [0x45, 0x78, 0x69, 0x66, 0, 0, ...new Array(20).fill(0x2a)]; // "Exif\0\0" + filler
    out.push(0xff, 0xe1, (payload.length + 2) >> 8, (payload.length + 2) & 0xff, ...payload);
  }
  if (opts.dhtFirst) {
    // A DHT segment whose bytes would decode as a plausible "frame" if mistaken for one.
    const payload = [0x00, 0x01, 0x23, 0x45, 0x67, 0x89, 0xab];
    out.push(0xff, 0xc4, 0, payload.length + 2, ...payload);
  }
  const sof = [0x08, height >> 8, height & 0xff, width >> 8, width & 0xff, 0x03, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1];
  out.push(0xff, opts.sof ?? 0xc0, 0, sof.length + 2, ...sof);
  out.push(0xff, 0xda, 0, 2);
  return new Uint8Array(out);
}

/** A PNG signature and an IHDR chunk declaring `width`×`height` (CRC left zero: nothing checks it). */
export function pngBytes(width: number, height: number): Uint8Array {
  const u32 = (n: number) => [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];
  return new Uint8Array([
    0x89,
    0x50,
    0x4e,
    0x47,
    0x0d,
    0x0a,
    0x1a,
    0x0a,
    ...u32(13),
    0x49,
    0x48,
    0x44,
    0x52,
    ...u32(width),
    ...u32(height),
    8,
    6,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
  ]);
}

/** {@link pngBytes} as the `b64_json` OpenAI returns. */
export function pngB64(width: number, height: number): string {
  return btoa(String.fromCharCode(...pngBytes(width, height)));
}
