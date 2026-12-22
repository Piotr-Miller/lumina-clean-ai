/**
 * Phase 1 of change `maxim-cloud-path`: does the app's browser half of the MAXIM recipe reproduce
 * what the owner rated blind in `maxim-recipe-verify-1`?
 *
 *   systemd-run --user --scope -p MemoryMax=3G npx tsx scripts/spikes/maxim-client-parity.ts
 *
 * The rated one-call recipe shrank S-20's sharp-decoded PNG with PIL's Lanczos to Bread's size,
 * sent it to MAXIM, and applied the Local gamma LUT that `scripts/spikes/maxim-denoise.py`'s
 * `gamma_lut` derives from S-19's `control-full`. The app will instead decode the photo in the
 * browser, redraw it on a canvas and use the Auto gamma it computes there. For each of the eight
 * tuning photos (never the s17-v2 holdout), in headless Chromium with every request intercepted:
 *
 *   resampler  the common JPEG, decoded as the app decodes an upload (object URL → HTMLImageElement),
 *              redrawn with the calls Phase 4's PNG redraw will use (sRGB 2D context, white fill,
 *              imageSmoothingQuality "high", drawImage to the rated input's exact size), encoded
 *              as PNG. Compared with the rated input: mean |Δ| over every RGB value on 0–255, and
 *              the grain ratio canvas / rated, where grain is the robust σ (1.4826 · MAD) of
 *              Rec.709 luma minus its 3 × 3 box mean (edges reflected).
 *   gamma      the app's own `sampleImageLuma` (bundled from src/ with esbuild) on that decoded
 *              image, then `recommendParams(stats, "local")` and `buildGammaLut(γ)` from src/,
 *              compared entry by entry with `gamma_lut(pid)`.
 *
 * Pass rules, fixed in plan.md Phase 1 before this ran: resampler mean |Δ| ≤ 0.5 and grain ratio
 * within 0.90–1.10 on all eight; gamma max |ΔLUT| ≤ 1 on all eight. Branch: a gamma failure stops
 * the plan; otherwise a resampler failure sends Phase 4 to a Lanczos downscale, and a pass keeps
 * canvas scaling.
 *
 * Writes context/changes/maxim-cloud-path/evaluations/parity.json and parity.md (numbers only; it
 * refuses to overwrite them) and the canvas PNGs under
 * test-photos/private/maxim-cloud-path-spike/parity/canvas/ (gitignored). No paid call, no network.
 *
 * Exit: 0 measured and written, whatever the verdict (the verdict is printed and recorded);
 * 2 refused before measuring (an input hash mismatch, a missing file, artifacts already present);
 * 1 any other failure.
 *
 * --app (plan Phase 4, check 4.7; owner decision 2026-12-22): the same inputs, measured against
 * the app's own MAXIM code instead of the Phase 1 canvas recipe.
 *
 *   systemd-run --user --scope -p MemoryMax=3G npx tsx scripts/spikes/maxim-client-parity.ts --app
 *
 *   resampler  the app's `drawMaximPng` (bundled from src/: a 1:1 strip read, then the
 *              Pillow-exact Lanczos port) at the rated input's exact size, encoded as PNG.
 *              Same rule as Phase 1: mean |Δ| ≤ 0.5 and grain ratio within 0.90–1.10.
 *   gamma      the app's `sampleMaximLuma`, then `recommendMaximGamma` and `buildGammaLut`.
 *              The revised rule: max |ΔLUT| ≤ 2 against `gamma_lut(pid)`, and the highlight-guard
 *              decision (`clipRatio > 0.005`) the same as the rated stats' on all eight.
 *
 * It records the time each call took in the page, writes evaluations/parity-app.json and
 * parity-app.md (refusing to overwrite them) and the PNGs under
 * test-photos/private/maxim-cloud-path-spike/parity/app/. A FAIL stops the plan for the owner.
 */
/* eslint-disable no-console -- a CLI whose report is its output */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { chromium, type Page } from "@playwright/test";
import { build } from "esbuild";
import sharp from "sharp";

import { recommendMaximGamma, recommendParams } from "../../src/lib/engines/auto-params";
import { buildGammaLut } from "../../src/lib/engines/image-helpers";
import type { LumaStats } from "../../src/lib/engines/types";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const PRIV = join(ROOT, "test-photos", "private");
const SPIKE = join(PRIV, "maxim-cloud-path-spike");
const EVAL = join(ROOT, "context", "changes", "maxim-cloud-path", "evaluations");
/** `--app`: measure the app's MAXIM redraw and sampler (Phase 4, check 4.7). */
const APP = process.argv.slice(2).includes("--app");
const CANVAS_OUT = join(SPIKE, "parity", APP ? "app" : "canvas");
const OUT_JSON = join(EVAL, APP ? "parity-app.json" : "parity.json");
const OUT_MD = join(EVAL, APP ? "parity-app.md" : "parity.md");
/** The Auto highlight guard (`auto-params.ts` `baseGamma`): `clipRatio` above this caps γ at 1.1. */
const HIGHLIGHT_GUARD_CLIP_RATIO = 0.005;
const TUNING = ["S17-01", "S17-02", "S17-03", "S17-04", "S17-05", "S17-06", "S17-07", "S17-21"] as const;
const ORIGIN = "http://parity.invalid";

const RULES = {
  resampler: { maxMeanAbsDelta: 0.5, grainRatioMin: 0.9, grainRatioMax: 1.1 },
  gamma: { maxLutDelta: 1 },
} as const;

/** 4.7's rules: the resampler rule unchanged, the gamma rule revised (owner decision 2026-12-22). */
const APP_RULES = {
  resampler: RULES.resampler,
  gamma: { maxLutDelta: 2, sameHighlightGuard: true, highlightGuardClipRatio: HIGHLIGHT_GUARD_CLIP_RATIO },
} as const;

/** Source files whose behaviour this measures; their hashes go into parity.json. */
const PROVENANCE_FILES = [
  "src/lib/engines/auto-params.client.ts",
  "src/lib/engines/auto-params.ts",
  "src/lib/engines/image-helpers.ts",
  "scripts/spikes/maxim-denoise.py",
  "scripts/spikes/maxim-client-parity.ts",
  ...(APP
    ? ["src/lib/engines/canvas-helpers.ts", "src/lib/engines/lanczos.ts", "src/lib/engines/redraw-bound.ts"]
    : []),
];

class Refused extends Error {}

const rel = (p: string) => relative(ROOT, p);
const sha256 = (b: Buffer | Uint8Array | string) => createHash("sha256").update(b).digest("hex");
const sha256File = (p: string) => sha256(readFileSync(p));

function readJson(p: string): unknown {
  if (!existsSync(p)) throw new Refused(`missing ${rel(p)}`);
  return JSON.parse(readFileSync(p, "utf8"));
}

interface PhotoInputs {
  pid: string;
  common: string;
  commonSha: string;
  rated: string;
  ratedSha: string;
  size: [number, number];
  ratedGamma: number;
  ratedStats: LumaStats;
}

/** Every input bound to the record that produced the rated image; refuses on any mismatch. */
function photoInputs(pid: string): PhotoInputs {
  const decoded = readJson(join(PRIV, "s20", "decoded", `${pid}.json`)) as { common_sha256: string };
  const common = join(PRIV, "s19", "inputs", `${pid}-common.jpg`);
  if (!existsSync(common)) throw new Refused(`${pid}: missing ${rel(common)}`);
  const commonSha = sha256File(common);
  if (commonSha !== decoded.common_sha256)
    throw new Refused(`${pid}: ${rel(common)} is not the common input S-20 decoded (sha256 differs)`);

  const prep = readJson(join(SPIKE, "prep.json")) as {
    photos: Partial<Record<string, { size: [number, number]; one_call_raw: { path: string } }>>;
  };
  const entry = prep.photos[pid];
  if (!entry) throw new Refused(`${pid}: not in ${rel(join(SPIKE, "prep.json"))}`);
  const meta = readJson(join(ROOT, dirname(entry.one_call_raw.path), "meta.json")) as {
    input: string;
    input_sha256: string;
    size: [number, number];
    status: string;
  };
  if (meta.status !== "succeeded") throw new Refused(`${pid}: the rated one-call run did not succeed`);
  const rated = join(ROOT, meta.input);
  if (!existsSync(rated) || sha256File(rated) !== meta.input_sha256)
    throw new Refused(`${pid}: ${meta.input} is missing or differs from the rated run's input`);
  if (meta.size[0] !== entry.size[0] || meta.size[1] !== entry.size[1])
    throw new Refused(`${pid}: the rated run's size ${meta.size.join("x")} is not prep.json's ${entry.size.join("x")}`);

  const auto = readJson(join(PRIV, "s19", "local", `${pid}.auto.json`)) as {
    common_sha256: string;
    stats: LumaStats;
    local: { gamma: number };
  };
  if (auto.common_sha256 !== commonSha) throw new Refused(`${pid}: the S-19 Auto record names another common input`);

  return {
    pid,
    common,
    commonSha,
    rated,
    ratedSha: meta.input_sha256,
    size: meta.size,
    ratedGamma: auto.local.gamma,
    ratedStats: auto.stats,
  };
}

/** The rated LUTs, from the spike's own `gamma_lut` (it exits unless the LUT reproduces control-full). */
function ratedLuts(): Record<string, number[]> {
  const code = [
    "import importlib.util, json, sys",
    "from pathlib import Path",
    "root = Path(sys.argv[1])",
    "spec = importlib.util.spec_from_file_location('md', root / 'scripts' / 'spikes' / 'maxim-denoise.py')",
    "md = importlib.util.module_from_spec(spec); spec.loader.exec_module(md)",
    "print(json.dumps({pid: [int(v) for v in md.gamma_lut(pid)] for pid in sys.argv[2:]}))",
  ].join("\n");
  try {
    const out = execFileSync("python3", ["-I", "-c", code, ROOT, ...TUNING], {
      encoding: "utf8",
      maxBuffer: 1 << 20,
      stdio: ["ignore", "pipe", "pipe"],
    });
    return JSON.parse(out) as Record<string, number[]>;
  } catch (e) {
    const err = e as { stderr?: string; message: string };
    throw new Refused(`maxim-denoise.py gamma_lut failed: ${(err.stderr ?? "").trim() || err.message}`);
  }
}

interface Rgb {
  data: Uint8Array;
  width: number;
  height: number;
}

async function decodeRgb(input: Buffer | string): Promise<Rgb> {
  const { data, info } = await sharp(input).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  if (info.channels !== 3) throw new Error(`decoded to ${String(info.channels)} channels, expected 3`);
  return { data: new Uint8Array(data.buffer, data.byteOffset, data.length), width: info.width, height: info.height };
}

/** Robust σ (1.4826 · MAD) of Rec.709 luma minus its 3 × 3 box mean, edges reflected as scipy's default. */
function grain(img: Rgb): number {
  const { data, width: w, height: h } = img;
  const y = new Float64Array(w * h);
  for (let i = 0; i < w * h; i++) y[i] = 0.2126 * data[i * 3] + 0.7152 * data[i * 3 + 1] + 0.0722 * data[i * 3 + 2];
  const clampIdx = (v: number, n: number) => (v < 0 ? 0 : v >= n ? n - 1 : v);
  const rows = new Float64Array(w * h);
  for (let r = 0; r < h; r++)
    for (let c = 0; c < w; c++)
      rows[r * w + c] = y[r * w + clampIdx(c - 1, w)] + y[r * w + c] + y[r * w + clampIdx(c + 1, w)];
  const resid = new Float64Array(w * h);
  for (let r = 0; r < h; r++)
    for (let c = 0; c < w; c++) {
      const box = (rows[clampIdx(r - 1, h) * w + c] + rows[r * w + c] + rows[clampIdx(r + 1, h) * w + c]) / 9;
      resid[r * w + c] = y[r * w + c] - box;
    }
  const median = (a: Float64Array) => {
    const s = Float64Array.from(a).sort();
    const m = s.length >> 1;
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  };
  const med = median(resid);
  const dev = resid.map((v) => Math.abs(v - med));
  return 1.4826 * median(dev);
}

interface BrowserResult {
  natural: [number, number];
  stats: LumaStats;
  png: string;
  /** --app only: time in the page, in ms. */
  sampleMs?: number;
  redrawMs?: number;
}

const round = (v: number, d: number) => Math.round(v * 10 ** d) / 10 ** d;

/** --app: the app's decode, then its own `sampleMaximLuma` and `drawMaximPng`, each timed in the page. */
async function appEvaluate(page: Page, url: string, w: number, h: number): Promise<BrowserResult> {
  return page.evaluate(
    async ({ url, w, h }): Promise<BrowserResult> => {
      const g = globalThis as unknown as {
        parity: {
          sampleMaximLuma: (img: HTMLImageElement) => LumaStats;
          drawMaximPng: (img: HTMLImageElement, size: { width: number; height: number }) => Promise<Blob>;
        };
      };
      const file = new File([await (await fetch(url)).blob()], "photo.jpg", { type: "image/jpeg" });
      // The app's decode: an object URL into an HTMLImageElement (canvas-helpers decodeFile).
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
      URL.revokeObjectURL(objectUrl);
      const t0 = performance.now();
      const stats = g.parity.sampleMaximLuma(img);
      const t1 = performance.now();
      const blob = await g.parity.drawMaximPng(img, { width: w, height: h });
      const t2 = performance.now();
      const bytes = new Uint8Array(await blob.arrayBuffer());
      let bin = "";
      for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      return {
        natural: [img.naturalWidth, img.naturalHeight],
        stats,
        png: btoa(bin),
        sampleMs: t1 - t0,
        redrawMs: t2 - t1,
      };
    },
    { url, w, h },
  );
}

interface AppRow {
  id: string;
  size: [number, number];
  resampler: {
    mean_abs_delta: number;
    max_abs_delta: number;
    identical_values?: number;
    total_values?: number;
    grain_ratio: number;
    pass: boolean;
  };
  gamma: {
    rated_gamma: number;
    browser_gamma: number;
    max_lut_delta: number;
    highlight_guard_rated?: boolean;
    highlight_guard_browser?: boolean;
    pass: boolean;
  };
  timing_ms?: { sample: number; redraw: number };
}

/** --app: write parity-app.json and parity-app.md for check 4.7. */
function writeApp(
  rows: AppRow[],
  resamplerPass: boolean,
  gammaPass: boolean,
  browserVersion: string,
  bundleJs: string,
): number {
  const verdict = {
    resampler: resamplerPass ? "PASS" : "FAIL",
    gamma: gammaPass ? "PASS" : "FAIL",
    check_4_7: resamplerPass && gammaPass ? "PASS" : "FAIL",
  };
  const now = new Date().toISOString();
  const env = {
    browser: `Chromium ${browserVersion} (Playwright ${(readJson(join(ROOT, "node_modules", "playwright-core", "package.json")) as { version: string }).version}, headless)`,
    node: process.version,
    sharp: sharp.versions,
  };
  const provenance = Object.fromEntries(PROVENANCE_FILES.map((f) => [f, sha256File(join(ROOT, f))]));
  writeFileSync(
    OUT_JSON,
    JSON.stringify(
      { measured_at: now, rules: APP_RULES, verdict, env, provenance, bundle_sha256: sha256(bundleJs), photos: rows },
      null,
      1,
    ) + "\n",
  );
  const yesNo = (v: boolean | undefined) => (v ? "yes" : "no");
  const md = [
    "# maxim-cloud-path — the app's MAXIM redraw and sampler against the rated inputs (plan Phase 4, check 4.7)",
    "",
    `Measured ${now} by \`scripts/spikes/maxim-client-parity.ts --app\` in ${env.browser}, every request intercepted (no network, no paid call). Numbers only; the PNGs stay in \`test-photos/private/maxim-cloud-path-spike/parity/app/\`.`,
    "",
    `**Verdict.** Resampler **${verdict.resampler}**, gamma **${verdict.gamma}**: check 4.7 **${verdict.check_4_7}**.${verdict.check_4_7 === "PASS" ? "" : " The plan stops here for the owner."}`,
    "",
    "**Rules (plan.md Phase 4, owner decision 2026-12-22, written before this run).** Resampler, unchanged from Phase 1: mean |Δ| ≤ 0.5 on 0–255 and grain ratio within 0.90–1.10, on all eight. Gamma, revised: max |ΔLUT| ≤ 2, and the highlight-guard decision (`clipRatio > 0.005`) the same as the rated stats', on all eight.",
    "",
    "| Photo | Size | Identical values | mean \\|Δ\\| | max \\|Δ\\| | Grain ratio | Resampler | γ rated | γ app | max \\|ΔLUT\\| | Guard rated | Guard app | Gamma | Sample ms | Redraw ms |",
    "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
    ...rows.map(
      (r) =>
        `| ${r.id} | ${r.size.join("×")} | ${String(r.resampler.identical_values)} / ${String(r.resampler.total_values)} | ${String(r.resampler.mean_abs_delta)} | ${String(r.resampler.max_abs_delta)} | ${String(r.resampler.grain_ratio)} | ${r.resampler.pass ? "pass" : "**FAIL**"} | ${String(round(r.gamma.rated_gamma, 4))} | ${String(round(r.gamma.browser_gamma, 4))} | ${String(r.gamma.max_lut_delta)} | ${yesNo(r.gamma.highlight_guard_rated)} | ${yesNo(r.gamma.highlight_guard_browser)} | ${r.gamma.pass ? "pass" : "**FAIL**"} | ${String(r.timing_ms?.sample)} | ${String(r.timing_ms?.redraw)} |`,
    ),
    "",
    "**What was compared.**",
    "",
    "- **Resampler.** The common JPEG decoded as the app decodes an upload, then the app's own `drawMaximPng` (bundled from `src/`): a 1:1 read in strips of at most 512 rows, the Pillow-exact Lanczos port, `putImageData` and a PNG encode, at the rated input's exact size. The reference is the rated input: PIL Lanczos of S-20's sharp-decoded PNG.",
    "- **Gamma.** The app's own `sampleMaximLuma` (the same strip read, then the Lanczos port to the ≤ 512 px size `sampleImageLuma` picks), then `recommendMaximGamma` and `buildGammaLut`, against the LUT `maxim-denoise.py`'s `gamma_lut` derives from `control-full`. The guard columns say whether `clipRatio > 0.005`: rated from the S-19 Auto records (the owner's Chrome), app from this run.",
    "- **Time.** Measured in the page with `performance.now()` around each call, headless with CPU raster, on this machine; a phone is slower.",
    "",
    "**Not checked.** One browser build, headless. The redraw is at the rated input's size; for S17-21 that is 1528×1016, while `maximUploadSize` gives 1536×1022 (short side rounded up). Fidelity is measured against the rated input, not rated again by eye.",
    "",
  ].join("\n");
  writeFileSync(OUT_MD, md);
  console.log(`\nresampler ${verdict.resampler}, gamma ${verdict.gamma} → check 4.7: ${verdict.check_4_7}`);
  console.log(`wrote ${rel(OUT_JSON)} and ${rel(OUT_MD)}`);
  return 0;
}

async function main(): Promise<number> {
  for (const p of [OUT_JSON, OUT_MD])
    if (existsSync(p)) throw new Refused(`${rel(p)} already exists; move it aside to measure again`);

  const inputs = TUNING.map(photoInputs);
  console.log("inputs verified: common JPEGs, rated inputs and S-19 Auto records match their records");
  const luts = ratedLuts();
  console.log("rated LUTs derived by maxim-denoise.py gamma_lut");

  const bundle = await build({
    stdin: {
      contents: APP
        ? 'import { sampleMaximLuma } from "./src/lib/engines/auto-params.client";\n' +
          'import { drawMaximPng } from "./src/lib/engines/canvas-helpers";\n' +
          "(globalThis as unknown as { parity: unknown }).parity = { sampleMaximLuma, drawMaximPng };\n"
        : 'import { sampleImageLuma } from "./src/lib/engines/auto-params.client";\n' +
          "(globalThis as unknown as { parity: unknown }).parity = { sampleImageLuma };\n",
      resolveDir: ROOT,
      loader: "ts",
      sourcefile: "parity-entry.ts",
    },
    bundle: true,
    format: "iife",
    platform: "browser",
    write: false,
  });
  const bundleJs = bundle.outputFiles[0].text;

  mkdirSync(CANVAS_OUT, { recursive: true });
  const browser = await chromium.launch();
  const browserVersion = browser.version();
  const rows = [];
  try {
    const context = await browser.newContext({ serviceWorkers: "block" });
    const page = await context.newPage();
    const blocked: string[] = [];
    await page.route("**/*", async (route) => {
      const url = route.request().url();
      if (url === `${ORIGIN}/`)
        return route.fulfill({ contentType: "text/html", body: "<!doctype html><title>parity</title>" });
      const inp = inputs.find((i) => url === `${ORIGIN}/${i.pid}.jpg`);
      if (inp) return route.fulfill({ contentType: "image/jpeg", body: readFileSync(inp.common) });
      blocked.push(url);
      return route.abort();
    });
    await page.goto(`${ORIGIN}/`);
    await page.addScriptTag({ content: bundleJs });

    for (const inp of inputs) {
      const [w, h] = inp.size;
      const res = APP
        ? await appEvaluate(page, `${ORIGIN}/${inp.pid}.jpg`, w, h)
        : await page.evaluate(
            async ({ url, w, h }): Promise<BrowserResult> => {
              const g = globalThis as unknown as { parity: { sampleImageLuma: (img: HTMLImageElement) => LumaStats } };
              const file = new File([await (await fetch(url)).blob()], "photo.jpg", { type: "image/jpeg" });
              // The app's decode: an object URL into an HTMLImageElement (canvas-helpers decodeFile).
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
              URL.revokeObjectURL(objectUrl);
              const stats = g.parity.sampleImageLuma(img);
              // Phase 4's PNG redraw: the Sunburst redraw's canvas calls, encoded as PNG.
              const canvas = document.createElement("canvas");
              canvas.width = w;
              canvas.height = h;
              const ctx = canvas.getContext("2d", { colorSpace: "srgb" });
              if (!ctx) throw new Error("Canvas 2D context unavailable.");
              ctx.fillStyle = "#ffffff";
              ctx.fillRect(0, 0, w, h);
              ctx.imageSmoothingQuality = "high";
              ctx.drawImage(img, 0, 0, w, h);
              const blob = await new Promise<Blob>((ok, fail) => {
                canvas.toBlob((b) => {
                  if (b) ok(b);
                  else fail(new Error("Canvas could not encode the image."));
                }, "image/png");
              });
              const bytes = new Uint8Array(await blob.arrayBuffer());
              let bin = "";
              for (let i = 0; i < bytes.length; i += 0x8000)
                bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
              return { natural: [img.naturalWidth, img.naturalHeight], stats, png: btoa(bin) };
            },
            { url: `${ORIGIN}/${inp.pid}.jpg`, w, h },
          );

      const png = Buffer.from(res.png, "base64");
      const pngPath = join(CANVAS_OUT, `${inp.pid}.png`);
      writeFileSync(pngPath, png);
      const canvasImg = await decodeRgb(png);
      const ratedImg = await decodeRgb(inp.rated);
      if (canvasImg.width !== w || canvasImg.height !== h || ratedImg.width !== w || ratedImg.height !== h)
        throw new Error(`${inp.pid}: sizes differ (canvas ${String(canvasImg.width)}x${String(canvasImg.height)})`);
      let sum = 0;
      let max = 0;
      for (let i = 0; i < canvasImg.data.length; i++) {
        const d = Math.abs(canvasImg.data[i] - ratedImg.data[i]);
        sum += d;
        if (d > max) max = d;
      }
      const meanAbs = sum / canvasImg.data.length;
      const grainRated = grain(ratedImg);
      const grainCanvas = grain(canvasImg);
      const ratio = grainCanvas / grainRated;

      const gamma = APP ? recommendMaximGamma(res.stats) : recommendParams(res.stats, "local").gamma;
      const lut = buildGammaLut(gamma);
      const rated = luts[inp.pid];
      let lutDelta = 0;
      for (let i = 0; i < 256; i++) lutDelta = Math.max(lutDelta, Math.abs(lut[i] - rated[i]));
      const guardRated = inp.ratedStats.clipRatio > HIGHLIGHT_GUARD_CLIP_RATIO;
      const guardBrowser = res.stats.clipRatio > HIGHLIGHT_GUARD_CLIP_RATIO;
      let identical = 0;
      for (let i = 0; i < canvasImg.data.length; i++) if (canvasImg.data[i] === ratedImg.data[i]) identical++;

      const resamplerPass =
        meanAbs <= RULES.resampler.maxMeanAbsDelta &&
        ratio >= RULES.resampler.grainRatioMin &&
        ratio <= RULES.resampler.grainRatioMax;
      const gammaPass = APP
        ? lutDelta <= APP_RULES.gamma.maxLutDelta && guardBrowser === guardRated
        : lutDelta <= RULES.gamma.maxLutDelta;
      const row = {
        id: inp.pid,
        natural: res.natural,
        size: inp.size,
        common_sha256: inp.commonSha,
        rated_input: { path: rel(inp.rated), sha256: inp.ratedSha },
        canvas_png: { path: rel(pngPath), sha256: sha256(png) },
        resampler: {
          mean_abs_delta: round(meanAbs, 4),
          max_abs_delta: max,
          ...(APP ? { identical_values: identical, total_values: canvasImg.data.length } : {}),
          grain_rated: round(grainRated, 4),
          grain_canvas: round(grainCanvas, 4),
          grain_ratio: round(ratio, 4),
          pass: resamplerPass,
        },
        gamma: {
          rated_gamma: inp.ratedGamma,
          browser_gamma: gamma,
          max_lut_delta: lutDelta,
          rated_stats: inp.ratedStats,
          browser_stats: res.stats,
          ...(APP ? { highlight_guard_rated: guardRated, highlight_guard_browser: guardBrowser } : {}),
          pass: gammaPass,
        },
        ...(APP ? { timing_ms: { sample: round(res.sampleMs ?? 0, 1), redraw: round(res.redrawMs ?? 0, 1) } } : {}),
      };
      rows.push(row);
      console.log(
        `${inp.pid} ${String(w)}x${String(h)}: ${APP ? `identical ${String(identical)}/${String(canvasImg.data.length)}, ` : ""}mean|Δ| ${row.resampler.mean_abs_delta}, grain ${row.resampler.grain_canvas}/${row.resampler.grain_rated} = ${row.resampler.grain_ratio} → ${resamplerPass ? "pass" : "FAIL"}; γ ${round(gamma, 4)} vs rated ${round(inp.ratedGamma, 4)}, max|ΔLUT| ${String(lutDelta)} → ${gammaPass ? "pass" : "FAIL"}`,
      );
    }
    if (blocked.length) throw new Error(`the page tried to reach the network: ${blocked.join(", ")}`);
  } finally {
    await browser.close();
  }

  const resamplerPass = rows.every((r) => r.resampler.pass);
  const gammaPass = rows.every((r) => r.gamma.pass);
  if (APP) return writeApp(rows, resamplerPass, gammaPass, browserVersion, bundleJs);
  const branch = !gammaPass ? "stop" : resamplerPass ? "canvas" : "lanczos";
  const verdict = {
    resampler: resamplerPass ? "PASS" : "FAIL",
    gamma: gammaPass ? "PASS" : "FAIL",
    branch,
  };
  const now = new Date().toISOString();
  const env = {
    browser: `Chromium ${browserVersion} (Playwright ${(readJson(join(ROOT, "node_modules", "playwright-core", "package.json")) as { version: string }).version}, headless)`,
    node: process.version,
    sharp: sharp.versions,
  };
  const provenance = Object.fromEntries(PROVENANCE_FILES.map((f) => [f, sha256File(join(ROOT, f))]));
  writeFileSync(
    OUT_JSON,
    JSON.stringify(
      { measured_at: now, rules: RULES, verdict, env, provenance, bundle_sha256: sha256(bundleJs), photos: rows },
      null,
      1,
    ) + "\n",
  );

  const branchText = {
    canvas: "**canvas** — Phase 4 keeps canvas `drawImage` scaling.",
    lanczos: "**lanczos** — Phase 4 implements the DOM-free Lanczos-3 downscale and re-runs this script against it.",
    stop: "**stop** — the browser's Auto gamma is not the rated gamma; the plan stops before Phase 4 and the finding goes to the owner and into `frame.md`.",
  }[branch];
  const md = [
    "# maxim-cloud-path — browser recipe parity (plan Phase 1)",
    "",
    `Measured ${now} by \`scripts/spikes/maxim-client-parity.ts\` in ${env.browser}, every request intercepted (no network, no paid call). Numbers only; the canvas PNGs stay in \`test-photos/private/maxim-cloud-path-spike/parity/canvas/\`.`,
    "",
    `**Verdict.** Resampler **${verdict.resampler}**, gamma **${verdict.gamma}**. Branch: ${branchText}`,
    "",
    "**Rules (plan.md Phase 1, written before the run).** Resampler: mean |Δ| ≤ 0.5 on 0–255 and grain ratio within 0.90–1.10, on all eight. Gamma: max |ΔLUT| ≤ 1, on all eight.",
    "",
    "| Photo | Size | mean \\|Δ\\| | max \\|Δ\\| | Grain rated | Grain canvas | Ratio | Resampler | γ rated | γ browser | max \\|ΔLUT\\| | Gamma |",
    "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
    ...rows.map(
      (r) =>
        `| ${r.id} | ${r.size.join("×")} | ${String(r.resampler.mean_abs_delta)} | ${String(r.resampler.max_abs_delta)} | ${String(r.resampler.grain_rated)} | ${String(r.resampler.grain_canvas)} | ${String(r.resampler.grain_ratio)} | ${r.resampler.pass ? "pass" : "**FAIL**"} | ${String(round(r.gamma.rated_gamma, 4))} | ${String(round(r.gamma.browser_gamma, 4))} | ${String(r.gamma.max_lut_delta)} | ${r.gamma.pass ? "pass" : "**FAIL**"} |`,
    ),
    "",
    "**What was compared.**",
    "",
    "- **Resampler.** The common JPEG decoded as the app decodes an upload, redrawn with the canvas calls Phase 4 will use (sRGB context, white fill, `imageSmoothingQuality = \"high\"`) at the rated input's exact size, encoded as PNG. The reference is the rated input: PIL Lanczos of S-20's sharp-decoded PNG. Grain is the robust σ (1.4826 · MAD) of Rec.709 luma minus its 3 × 3 box mean, before any gamma.",
    "- **Gamma.** The app's own `sampleImageLuma` (bundled from `src/`) on the same decoded image, then `recommendParams(stats, \"local\")` and `buildGammaLut(γ)`, against the LUT `maxim-denoise.py`'s `gamma_lut` derives from `control-full`. The rated γ came from the owner's Chrome 156 (S-19 Auto records).",
    "",
    "**Not checked.** One browser build, headless, with CPU raster: a GPU-accelerated desktop Chrome, Firefox and Safari may scale differently. The redraw is at the rated input's size; for S17-21 that is 1528×1016, while Phase 4's long-edge rule would give 1536×1021. Fidelity is measured against the rated input, not rated again by eye.",
    "",
  ].join("\n");
  writeFileSync(OUT_MD, md);
  console.log(`\nresampler ${verdict.resampler}, gamma ${verdict.gamma} → branch: ${branch}`);
  console.log(`wrote ${rel(OUT_JSON)} and ${rel(OUT_MD)}`);
  return 0;
}

main().then(
  (code) => process.exit(code),
  (e: unknown) => {
    if (e instanceof Refused) {
      console.error(`refused: ${e.message}`);
      process.exit(2);
    }
    console.error(e instanceof Error ? (e.stack ?? e.message) : String(e));
    process.exit(1);
  },
);
