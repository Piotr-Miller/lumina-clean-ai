import { describe, expect, it } from "vitest";
import { AUTO_SAMPLE_MAX_EDGE, autoSampleSize, computeLumaStats } from "@/lib/engines/auto-params";
import { EXACT_SAMPLE_STRIP_ROWS, sampleExactLuma } from "@/lib/engines/exact-sample";
import { lanczosResize } from "@/lib/engines/lanczos";

/**
 * `sampleExactLuma` is the deterministic Auto sample (change `local-auto-deterministic-sample`).
 * It must give exactly the stats of the whole-image path MAXIM's Auto was rated on: a full-size
 * read, `lanczosResize` to `autoSampleSize`, then `computeLumaStats`. And it must give them for
 * every strip height, since the worker reads strips.
 */

/** A deterministic night-ish RGBA image: dark noise, a brighter band and a few clipped pixels. */
function nightImage(width: number, height: number, seed: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(width * height * 4);
  let state = seed >>> 0;
  const next = () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) >>> 24;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4;
      const band = y > height * 0.6 && y < height * 0.7 ? 90 : 0;
      const clipped = (x * 7 + y * 13) % 997 === 0;
      for (let c = 0; c < 3; c++) out[o + c] = clipped ? 255 : Math.min(255, 10 + band + (next() >> 2));
      out[o + 3] = 255;
    }
  }
  return out;
}

/** The whole-image path: a full-size buffer, `lanczosResize`, `computeLumaStats`. */
function wholeImageStats(rgba: Uint8ClampedArray, width: number, height: number) {
  const size = autoSampleSize(width, height);
  return computeLumaStats(lanczosResize(rgba, width, height, size.width, size.height));
}

function stripReader(rgba: Uint8ClampedArray, width: number, calls: [number, number][]) {
  return (y: number, rows: number) => {
    calls.push([y, rows]);
    return rgba.subarray(y * width * 4, (y + rows) * width * 4);
  };
}

describe("autoSampleSize", () => {
  it("caps the longest edge at 512 and keeps the aspect by rounding", () => {
    expect(AUTO_SAMPLE_MAX_EDGE).toBe(512);
    expect(autoSampleSize(4032, 3024)).toEqual({ width: 512, height: 384 });
    expect(autoSampleSize(3072, 4080)).toEqual({ width: 386, height: 512 });
    expect(autoSampleSize(1200, 800)).toEqual({ width: 512, height: 341 });
  });

  it("keeps an image already within the cap at its own size", () => {
    expect(autoSampleSize(512, 512)).toEqual({ width: 512, height: 512 });
    expect(autoSampleSize(300, 200)).toEqual({ width: 300, height: 200 });
    expect(autoSampleSize(1, 1)).toEqual({ width: 1, height: 1 });
  });

  it("never rounds a side down to zero", () => {
    expect(autoSampleSize(6000, 1)).toEqual({ width: 512, height: 1 });
    expect(autoSampleSize(3, 40000)).toEqual({ width: 1, height: 512 });
  });
});

describe("sampleExactLuma — equals the whole-image path", () => {
  const SHAPES: [name: string, w: number, h: number][] = [
    ["a landscape photo shape", 1200, 800],
    ["a portrait photo shape", 640, 900],
    ["an image within the cap (no downscale)", 300, 200],
    ["a tall image over 100:1 (the vertical-first branch)", 4, 600],
    ["a single pixel", 1, 1],
  ];
  for (const [name, w, h] of SHAPES) {
    it(`${name}, ${String(w)}×${String(h)}: the same stats for strips of 1, 7, 512 and ${String(h)} rows`, () => {
      const rgba = nightImage(w, h, w * 17 + h);
      const expected = wholeImageStats(rgba, w, h);
      for (const strip of [1, 7, 512, h]) {
        expect(sampleExactLuma(w, h, stripReader(rgba, w, []), strip), `strip ${String(strip)}`).toEqual(expected);
      }
    });
  }

  it("analyzes an image within the cap pixel for pixel", () => {
    const rgba = nightImage(300, 200, 5);
    expect(sampleExactLuma(300, 200, stripReader(rgba, 300, []))).toEqual(computeLumaStats(rgba));
  });

  it("reads every row once, top to bottom, in strips of at most 512 rows by default", () => {
    expect(EXACT_SAMPLE_STRIP_ROWS).toBe(512);
    const calls: [number, number][] = [];
    sampleExactLuma(20, 1100, stripReader(nightImage(20, 1100, 3), 20, calls));
    expect(calls).toEqual([
      [0, 512],
      [512, 512],
      [1024, 76],
    ]);
  });
});

describe("sampleExactLuma — arguments", () => {
  it("rejects a non-positive or non-integer strip height", () => {
    const read = () => new Uint8ClampedArray(4);
    expect(() => sampleExactLuma(1, 1, read, 0)).toThrow(RangeError);
    expect(() => sampleExactLuma(1, 1, read, 2.5)).toThrow(RangeError);
  });

  it("rejects a strip of the wrong length", () => {
    expect(() => sampleExactLuma(2, 2, () => new Uint8ClampedArray(4))).toThrow(/expected 16 values/);
  });

  it("rejects a non-positive size", () => {
    expect(() => sampleExactLuma(0, 5, () => new Uint8ClampedArray(0))).toThrow(RangeError);
  });
});
