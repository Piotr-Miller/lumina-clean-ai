/**
 * Test-only builders of minimal JPEG and PNG headers for the Sunburst tests
 * (`openai-images.test.ts`, `start-core.test.ts`). Not imported by `index.ts`,
 * so it never reaches the deployed bundle. The JPEG headers carry only what the
 * header parser reads; {@link pngBytes} is a complete PNG that decodes.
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

const u32 = (n: number) => [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of bytes) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const typeAndData = new Uint8Array(4 + data.length);
  for (let i = 0; i < 4; i++) typeAndData[i] = type.charCodeAt(i);
  typeAndData.set(data, 4);
  const out = new Uint8Array(12 + data.length);
  out.set(u32(data.length), 0);
  out.set(typeAndData, 4);
  out.set(u32(crc32(typeAndData)), 8 + data.length);
  return out;
}

/** zlib stream of `raw` in stored (uncompressed) deflate blocks, with its Adler-32. */
function zlibStored(raw: Uint8Array): Uint8Array {
  const parts: number[] = [0x78, 0x01];
  for (let i = 0; i < raw.length || i === 0; i += 0xffff) {
    const len = Math.min(0xffff, raw.length - i);
    const final = i + len >= raw.length ? 1 : 0;
    parts.push(final, len & 0xff, len >> 8, ~len & 0xff, (~len >> 8) & 0xff);
    for (let j = 0; j < len; j++) parts.push(raw[i + j]);
    if (len === 0) break;
  }
  let a = 1;
  let b = 0;
  for (const x of raw) {
    a = (a + x) % 65521;
    b = (b + a) % 65521;
  }
  parts.push(...u32(((b << 16) | a) >>> 0));
  return new Uint8Array(parts);
}

const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

function ihdr(width: number, height: number, bitDepth: number, colorType: number): Uint8Array {
  return chunk("IHDR", new Uint8Array([...u32(width), ...u32(height), bitDepth, colorType, 0, 0, 0]));
}

/**
 * A complete, decodable PNG of `width`×`height`: 1-bit grayscale, all black,
 * stored-deflate IDAT, real CRCs. Small enough to build at the request sizes.
 */
export function pngBytes(width: number, height: number): Uint8Array {
  const rowBytes = 1 + Math.ceil(width / 8); // filter byte + packed pixels
  const raw = new Uint8Array(rowBytes * height); // filter 0, every pixel 0
  const parts = [
    new Uint8Array(PNG_SIG),
    ihdr(width, height, 1, 0),
    chunk("IDAT", zlibStored(raw)),
    chunk("IEND", new Uint8Array(0)),
  ];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

/** Only the signature and IHDR — what a truncated answer looks like. */
export function pngHeaderOnly(width: number, height: number): Uint8Array {
  return new Uint8Array([...PNG_SIG, ...ihdr(width, height, 8, 6)]);
}

/** Bytes as base64, in slices so a large image does not overflow the argument list. */
export function toB64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/** {@link pngBytes} as the `b64_json` OpenAI returns. */
export function pngB64(width: number, height: number): string {
  return toB64(pngBytes(width, height));
}

/**
 * The plan's six billing-limit codes (Definitions, "Sunburst failure codes"),
 * listed here independently of production's BILLING_LIMIT_CODES, so dropping or
 * misspelling one there fails a test (impl review phase 3, F7).
 */
export const PLAN_BILLING_LIMIT_CODES = [
  "project_spend_limit_exceeded",
  "organization_spend_limit_exceeded",
  "api_key_spend_limit_exceeded",
  "credit_balance_exhausted",
  "insufficient_quota",
  "billing_hard_limit_reached",
] as const;
