/**
 * Research for change `local-auto-deterministic-sample`: what would a deterministic Auto sample
 * cost the Local engine, and where does each candidate put Local's Auto gamma?
 *
 *   systemd-run --user --scope -p MemoryMax=3G npx tsx scripts/spikes/local-auto-sampler.ts
 *
 * For each of the eight tuning photos (S-19's full-size common JPEGs, never the s17-v2 holdout),
 * in headless Chromium with every request intercepted (no network, no paid call), the photo is
 * decoded as the app decodes an upload (object URL → HTMLImageElement) and sampled four ways:
 *
 *   canvas-low   the app's current Local sampler, `sampleImageLuma` (drawImage to ≤ 512 px with
 *                the browser's default smoothing): what Local's Auto uses today.
 *   canvas-high  the same drawImage with `imageSmoothingQuality = "high"`: the browser's other
 *                resampler, to show how far the canvas result moves with the resampler alone.
 *   exact        the MAXIM path's `sampleMaximLuma`: the 1:1 strip read (`readImageRgba`), then
 *                the Pillow-exact Lanczos port to the same ≤ 512 px size.
 *   box          the same 1:1 strip read, then an area-weighted (box) average to that size,
 *                written here: a cheaper deterministic candidate.
 *
 * Each sampler's stats go through the app's `recommendParams(stats, "local")`. Time is measured in
 * the page with `performance.now()`: the first call (cold) and the median of three more, for the
 * read and the resample separately, unthrottled and with CDP CPU throttling ×4 (a rough stand-in
 * for a mid-range phone; it slows script, not the decoder threads).
 *
 * --browser=firefox|webkit runs the same samplers in Playwright's Firefox or WebKit build instead,
 * unthrottled only (CPU throttling is a Chromium DevTools feature), and every run records a hash
 * of each photo's 1:1 read, so a decode that differs between engines shows up directly:
 *
 *   systemd-run --user --scope -p MemoryMax=3G npx tsx scripts/spikes/local-auto-sampler.ts --browser=firefox
 *
 * Playwright's Firefox build turns ICC colour correction off (`gfx.color_management.mode` 0 in its
 * playwright.cfg, for reproducible screenshots); a shipped Firefox defaults to 2, correcting tagged
 * images. --firefox-default-cm launches Firefox with mode 2, and adds -cm to the output names.
 * --firefox-display-profile=<icc> also sets `gfx.color_management.display_profile`, standing in
 * for a wide-gamut monitor, and adds -display to the output names.
 *
 * --originals samples the licensed originals in test-photos/licensed/ instead (the files a user
 * would upload, with their own ICC profiles and EXIF orientation), and adds -originals to the
 * output names.
 *
 * Writes context/changes/local-auto-deterministic-sample/evaluations/sampler-cost.md and
 * results/sampler-cost.json, or sampler-cost-<browser>.md and .json for another engine (numbers
 * only; refuses to overwrite them). The JSON sits under results/ because the AI review strips
 * every results/<name>.json from its diff (review.yml), and ~130 KB of it would otherwise crowd
 * out the code. Exit: 0 measured and written;
 * 2 refused before measuring (a missing input, artifacts already present); 1 any other failure.
 */
/* eslint-disable no-console -- a CLI whose report is its output */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { chromium, firefox, type Page, webkit } from "@playwright/test";
import { build } from "esbuild";

import { recommendParams } from "../../src/lib/engines/auto-params";
import type { LumaStats } from "../../src/lib/engines/types";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const INPUTS = join(ROOT, "test-photos", "private", "s19", "inputs");
const LICENSED = join(ROOT, "test-photos", "licensed");
const ORIGINALS = process.argv.slice(2).includes("--originals");
/** The tuning photos' licensed originals (`test-photos/fetch.sh` FETCH), by S-17 id. */
const ORIGINAL_FILES: Record<string, string> = {
  "S17-01": "01-aurora-fjord-kirkjufell.jpg",
  "S17-02": "02-aurora-frozen-lake-norway.jpg",
  "S17-03": "03-aurora-reykjanes-snow-lava.jpg",
  "S17-04": "04-phone-whitehouse-iphone13pro.jpg",
  "S17-05": "05-phone-walgreens-pixel7.jpg",
  "S17-06": "06-phone-rain-galaxys24ultra.jpg",
  "S17-07": "07-night-portrait.jpg",
  "S17-21": "21-kangchenjunga.jpg",
};
const EVAL = join(ROOT, "context", "changes", "local-auto-deterministic-sample", "evaluations");
const ENGINES = { chromium, firefox, webkit } as const;
const BROWSER_ARG = process.argv.slice(2).find((a) => a.startsWith("--browser="));
const BROWSER = (BROWSER_ARG ? BROWSER_ARG.slice("--browser=".length) : "chromium") as keyof typeof ENGINES;
const FIREFOX_DEFAULT_CM = process.argv.slice(2).includes("--firefox-default-cm");
const DISPLAY_ARG = process.argv.slice(2).find((a) => a.startsWith("--firefox-display-profile="));
const FIREFOX_DISPLAY_PROFILE = DISPLAY_ARG ? resolve(DISPLAY_ARG.slice("--firefox-display-profile=".length)) : null;
const SUFFIX =
  (BROWSER === "chromium" ? "" : `-${BROWSER}`) +
  (FIREFOX_DEFAULT_CM ? "-cm" : "") +
  (FIREFOX_DISPLAY_PROFILE ? "-display" : "") +
  (ORIGINALS ? "-originals" : "");
const OUT_JSON = join(EVAL, "results", `sampler-cost${SUFFIX}.json`);
const OUT_MD = join(EVAL, `sampler-cost${SUFFIX}.md`);
const TUNING = ["S17-01", "S17-02", "S17-03", "S17-04", "S17-05", "S17-06", "S17-07", "S17-21"] as const;
const SAMPLERS = ["canvas-low", "canvas-high", "exact", "box"] as const;
const THROTTLES: readonly number[] = BROWSER === "chromium" ? [1, 4] : [1];
const REPEATS = 3;
const ORIGIN = "http://sampler.invalid";
const HIGHLIGHT_GUARD_CLIP_RATIO = 0.005;

const PROVENANCE_FILES = [
  "src/lib/engines/auto-params.client.ts",
  "src/lib/engines/auto-params.ts",
  "src/lib/engines/canvas-helpers.ts",
  "src/lib/engines/lanczos.ts",
  "scripts/spikes/local-auto-sampler.ts",
];

class Refused extends Error {}

const rel = (p: string) => relative(ROOT, p);
const sha256 = (b: Buffer | string) => createHash("sha256").update(b).digest("hex");

type Sampler = (typeof SAMPLERS)[number];

interface Timing {
  readMs: number;
  resampleMs: number;
  totalMs: number;
}

interface PageResult {
  natural: [number, number];
  readHash: string;
  stats: Record<Sampler, LumaStats>;
  cold: Record<Sampler, Timing>;
  median: Record<Sampler, Timing>;
}

const ENTRY = `
import { sampleImageLuma } from "./src/lib/engines/auto-params.client";
import { computeLumaStats } from "./src/lib/engines/auto-params";
import { readImageRgba } from "./src/lib/engines/canvas-helpers";
import { lanczosResize } from "./src/lib/engines/lanczos";

function sampleSize(width: number, height: number) {
  const scale = Math.min(1, 512 / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

/** Area-weighted average of a source interval per output pixel, one axis at a time. */
function boxResize(src: Uint8ClampedArray, sw: number, sh: number, dw: number, dh: number): Uint8ClampedArray {
  const weights = (sn: number, dn: number) => {
    const s = sn / dn;
    const out: { start: number; w: Float32Array }[] = [];
    for (let o = 0; o < dn; o++) {
      const a = o * s, b = (o + 1) * s;
      const start = Math.floor(a), end = Math.min(sn, Math.ceil(b));
      const w = new Float32Array(end - start);
      for (let i = start; i < end; i++) w[i - start] = (Math.min(b, i + 1) - Math.max(a, i)) / s;
      out.push({ start, w });
    }
    return out;
  };
  const wx = weights(sw, dw), wy = weights(sh, dh);
  const tmp = new Float32Array(dw * sh * 3);
  for (let y = 0; y < sh; y++) {
    const row = y * sw * 4;
    for (let x = 0; x < dw; x++) {
      const { start, w } = wx[x];
      let r = 0, g = 0, b = 0;
      for (let k = 0; k < w.length; k++) {
        const p = row + (start + k) * 4;
        r += src[p] * w[k]; g += src[p + 1] * w[k]; b += src[p + 2] * w[k];
      }
      const t = (y * dw + x) * 3;
      tmp[t] = r; tmp[t + 1] = g; tmp[t + 2] = b;
    }
  }
  const out = new Uint8ClampedArray(dw * dh * 4);
  for (let y = 0; y < dh; y++) {
    const { start, w } = wy[y];
    for (let x = 0; x < dw; x++) {
      let r = 0, g = 0, b = 0;
      for (let k = 0; k < w.length; k++) {
        const t = ((start + k) * dw + x) * 3;
        r += tmp[t] * w[k]; g += tmp[t + 1] * w[k]; b += tmp[t + 2] * w[k];
      }
      const o = (y * dw + x) * 4;
      out[o] = Math.round(r); out[o + 1] = Math.round(g); out[o + 2] = Math.round(b); out[o + 3] = 255;
    }
  }
  return out;
}

function canvasHigh(img: HTMLImageElement) {
  const { width, height } = sampleSize(img.naturalWidth, img.naturalHeight);
  const c = document.createElement("canvas");
  c.width = width; c.height = height;
  const ctx = c.getContext("2d");
  if (!ctx) throw new Error("no 2d context");
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(img, 0, 0, width, height);
  return computeLumaStats(ctx.getImageData(0, 0, width, height).data);
}

function run(name: string, img: HTMLImageElement) {
  const t0 = performance.now();
  if (name === "canvas-low") { const s = sampleImageLuma(img); const t = performance.now() - t0; return { stats: s, readMs: 0, resampleMs: t, totalMs: t }; }
  if (name === "canvas-high") { const s = canvasHigh(img); const t = performance.now() - t0; return { stats: s, readMs: 0, resampleMs: t, totalMs: t }; }
  const src = readImageRgba(img);
  const t1 = performance.now();
  const size = sampleSize(src.width, src.height);
  const px = name === "exact"
    ? lanczosResize(src.data, src.width, src.height, size.width, size.height)
    : boxResize(src.data, src.width, src.height, size.width, size.height);
  const stats = computeLumaStats(px);
  const t2 = performance.now();
  return { stats, readMs: t1 - t0, resampleMs: t2 - t1, totalMs: t2 - t0 };
}

/** FNV-1a over the 1:1 read: equal hashes mean the engines decoded the same pixels. */
function readHash(img: HTMLImageElement) {
  const { data } = readImageRgba(img);
  let h = 2166136261;
  for (let i = 0; i < data.length; i++) { h ^= data[i]; h = Math.imul(h, 16777619) >>> 0; }
  return h.toString(16).padStart(8, "0") + ":" + String(data.length);
}

(globalThis as unknown as { sampler: unknown }).sampler = { run, readHash };
`;

async function measure(page: Page, url: string): Promise<PageResult> {
  return page.evaluate(
    async ({ url, samplers, repeats }) => {
      interface Run {
        stats: unknown;
        readMs: number;
        resampleMs: number;
        totalMs: number;
      }
      const g = globalThis as unknown as {
        sampler: { run: (n: string, img: HTMLImageElement) => Run; readHash: (img: HTMLImageElement) => string };
      };
      const file = new File([await (await fetch(url)).blob()], "photo.jpg", { type: "image/jpeg" });
      const objectUrl = URL.createObjectURL(file);
      const img = await new Promise<HTMLImageElement>((ok, fail) => {
        const el = new Image();
        el.onload = () => {
          ok(el);
        };
        el.onerror = () => {
          fail(new Error("Image failed to decode."));
        };
        el.src = objectUrl;
      });
      await img.decode();
      const stats: Record<string, unknown> = {};
      const cold: Record<string, unknown> = {};
      const median: Record<string, unknown> = {};
      for (const name of samplers) {
        const first = g.sampler.run(name, img);
        stats[name] = first.stats;
        cold[name] = { readMs: first.readMs, resampleMs: first.resampleMs, totalMs: first.totalMs };
        const runs: Run[] = [];
        for (let i = 0; i < repeats; i++) runs.push(g.sampler.run(name, img));
        // No named helper here: tsx keeps function names with an `__name` call the page lacks.
        const half = Math.floor(runs.length / 2);
        median[name] = {
          readMs: runs.map((r) => r.readMs).sort((a, b) => a - b)[half],
          resampleMs: runs.map((r) => r.resampleMs).sort((a, b) => a - b)[half],
          totalMs: runs.map((r) => r.totalMs).sort((a, b) => a - b)[half],
        };
      }
      URL.revokeObjectURL(objectUrl);
      const readHash = g.sampler.readHash(img);
      return { natural: [img.naturalWidth, img.naturalHeight], readHash, stats, cold, median } as never;
    },
    { url, samplers: [...SAMPLERS], repeats: REPEATS },
  );
}

const r1 = (n: number) => Math.round(n * 10) / 10;
const r4 = (n: number) => Math.round(n * 10000) / 10000;

async function main(): Promise<number> {
  for (const p of [OUT_JSON, OUT_MD])
    if (existsSync(p)) throw new Refused(`${rel(p)} already exists; move it aside to measure again`);
  const inputs = TUNING.map((pid) => {
    const path = ORIGINALS ? join(LICENSED, ORIGINAL_FILES[pid]) : join(INPUTS, `${pid}-common.jpg`);
    if (!existsSync(path)) throw new Refused(`${pid}: missing ${rel(path)}`);
    const bytes = readFileSync(path);
    return { pid, path, bytes, sha: sha256(bytes) };
  });

  const bundle = await build({
    stdin: { contents: ENTRY, resolveDir: ROOT, loader: "ts", sourcefile: "sampler-entry.ts" },
    bundle: true,
    format: "iife",
    platform: "browser",
    write: false,
  });
  const bundleJs = bundle.outputFiles[0].text;

  const browser = await ENGINES[BROWSER].launch(
    BROWSER === "firefox" && FIREFOX_DEFAULT_CM
      ? {
          firefoxUserPrefs: {
            "gfx.color_management.mode": 2,
            ...(FIREFOX_DISPLAY_PROFILE ? { "gfx.color_management.display_profile": FIREFOX_DISPLAY_PROFILE } : {}),
          },
        }
      : {},
  );
  const browserVersion = browser.version();
  const results: Record<number, Record<string, PageResult>> = {};
  const blocked: string[] = [];
  try {
    for (const rate of THROTTLES) {
      results[rate] = {};
      const context = await browser.newContext({ serviceWorkers: "block" });
      const page = await context.newPage();
      await page.route("**/*", async (route) => {
        const url = route.request().url();
        if (url === `${ORIGIN}/`)
          return route.fulfill({ contentType: "text/html", body: "<!doctype html><title>s</title>" });
        const inp = inputs.find((i) => url === `${ORIGIN}/${i.pid}.jpg`);
        if (inp) return route.fulfill({ contentType: "image/jpeg", body: inp.bytes });
        blocked.push(url);
        return route.abort();
      });
      await page.goto(`${ORIGIN}/`);
      await page.addScriptTag({ content: bundleJs });
      if (BROWSER === "chromium") {
        const cdp = await context.newCDPSession(page);
        await cdp.send("Emulation.setCPUThrottlingRate", { rate });
      }
      for (const inp of inputs) {
        results[rate][inp.pid] = await measure(page, `${ORIGIN}/${inp.pid}.jpg`);
        console.log(`×${rate} ${inp.pid}: measured`);
      }
      await context.close();
    }
  } finally {
    await browser.close();
  }

  const rows = inputs.map((inp) => {
    const base = results[1][inp.pid];
    const per = Object.fromEntries(
      SAMPLERS.map((s) => {
        const st = base.stats[s];
        const gamma = recommendParams(st, "local").gamma;
        return [
          s,
          {
            gamma: r4(gamma),
            clipRatio: r4(st.clipRatio),
            p50: r4(st.p50),
            p95: r4(st.p95),
            guard: st.clipRatio > HIGHLIGHT_GUARD_CLIP_RATIO,
          },
        ];
      }),
    );
    const timing = Object.fromEntries(
      THROTTLES.map((rate) => [
        `x${rate}`,
        Object.fromEntries(
          SAMPLERS.map((s) => [s, { cold: results[rate][inp.pid].cold[s], median: results[rate][inp.pid].median[s] }]),
        ),
      ]),
    );
    return { pid: inp.pid, sha256: inp.sha, natural: base.natural, readHash: base.readHash, samplers: per, timing };
  });

  const provenance = Object.fromEntries(PROVENANCE_FILES.map((f) => [f, sha256(readFileSync(join(ROOT, f)))]));
  const measuredAt = new Date().toISOString();
  mkdirSync(join(EVAL, "results"), { recursive: true });
  writeFileSync(
    OUT_JSON,
    JSON.stringify(
      {
        measuredAt,
        browser: `${BROWSER} ${browserVersion} (Playwright, headless)`,
        throttles: THROTTLES,
        repeats: REPEATS,
        provenance,
        blocked,
        rows,
      },
      null,
      2,
    ) + "\n",
  );

  const md: string[] = [];
  md.push("# local-auto-deterministic-sample — what a deterministic Local Auto sample costs", "");
  md.push(
    `Measured ${measuredAt} by \`scripts/spikes/local-auto-sampler.ts\` in ${BROWSER} ${browserVersion} (Playwright, headless), every request intercepted (no network, no paid call). Inputs: ${ORIGINALS ? "the licensed originals of the eight tuning photos in `test-photos/licensed/`, with their own ICC profiles" : "S-19's full-size common JPEGs of the eight tuning photos (gitignored)"}, never the holdout. Numbers only; raw values and read hashes in \`results/sampler-cost${SUFFIX}.json\`.`,
    "",
  );
  md.push("## Local Auto gamma by sampler", "");
  md.push(
    "| Photo | Size | canvas-low γ (today) | canvas-high γ | exact γ | box γ | guard low/high/exact/box | clipRatio low / exact / box |",
  );
  md.push("| --- | --- | --- | --- | --- | --- | --- | --- |");
  for (const r of rows) {
    const s = r.samplers;
    const yn = (b: boolean) => (b ? "y" : "n");
    md.push(
      `| ${r.pid} | ${r.natural[0]}×${r.natural[1]} | ${s["canvas-low"].gamma} | ${s["canvas-high"].gamma} | ${s.exact.gamma} | ${s.box.gamma} | ${yn(s["canvas-low"].guard)}/${yn(s["canvas-high"].guard)}/${yn(s.exact.guard)}/${yn(s.box.guard)} | ${s["canvas-low"].clipRatio} / ${s.exact.clipRatio} / ${s.box.clipRatio} |`,
    );
  }
  for (const rate of THROTTLES) {
    md.push("", `## Time in the page, CPU ×${rate} (ms; cold first call, then median of ${REPEATS})`, "");
    md.push(
      "| Photo | canvas-low | canvas-high | exact read + resample (cold) | exact total (median) | box read + resample (cold) | box total (median) |",
    );
    md.push("| --- | --- | --- | --- | --- | --- | --- |");
    for (const r of rows) {
      const t = r.timing[`x${rate}`] as Record<Sampler, { cold: Timing; median: Timing }>;
      md.push(
        `| ${r.pid} | ${r1(t["canvas-low"].cold.totalMs)} | ${r1(t["canvas-high"].cold.totalMs)} | ${r1(t.exact.cold.readMs)} + ${r1(t.exact.cold.resampleMs)} | ${r1(t.exact.median.totalMs)} | ${r1(t.box.cold.readMs)} + ${r1(t.box.cold.resampleMs)} | ${r1(t.box.median.totalMs)} |`,
      );
    }
  }
  md.push(
    "",
    "**Not checked.** One browser build, headless, CPU raster; a GPU-accelerated desktop Chrome, Firefox and Safari were not run. CPU throttling slows script on the main thread, not image decoding, so it is only a rough phone stand-in. The canvas samplers' cost excludes the decode, which the app pays anyway.",
  );
  writeFileSync(OUT_MD, md.join("\n") + "\n");
  console.log(`wrote ${rel(OUT_JSON)} and ${rel(OUT_MD)}; blocked requests: ${blocked.length}`);
  return 0;
}

main().then(
  (code) => process.exit(code),
  (err: unknown) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(err instanceof Refused ? 2 : 1);
  },
);
