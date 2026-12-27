/**
 * local-auto-exact-sample.spec.ts
 *
 * change: context/archive/2026-12-25-local-auto-deterministic-sample/plan.md, Phase 4
 * risk: the risk Phase 4 of change `local-auto-deterministic-sample` names: in
 *       the built app, Local's Auto in a real browser must come from the
 *       worker's exact sample (the decoded pixels downscaled by the Pillow-exact
 *       Lanczos port), not from the browser's canvas downscale, whose result
 *       differs by browser. A regression back to the canvas sample — the worker
 *       not emitted, not started, or its result ignored — passes every unit
 *       test, because the fallback still gives a plausible gamma. One flow: an
 *       anonymous visitor uploads a fine-stripe PNG with Local selected, waits
 *       for Auto, and the Brightness (gamma) slider must show the gamma Node
 *       computes from the same file through the same engine code.
 * seed: tests/e2e/seed.spec.ts
 *
 * Fixture: `fixtures/local-auto-stripes-2048.png` (fixtures/README.md), a
 * lossless PNG with no colour chunk, so the browser decodes the very bytes
 * Node reads. Its 3 px stripes alias in Chromium's canvas downscale, so the
 * two samplers give Auto gammas about 0.15 apart. The test re-checks that
 * separation in the running browser before relying on it: if a Chromium
 * update ever made the canvas agree, the test would stop protecting anything,
 * so it fails and says so instead of passing.
 *
 * Nothing is mocked and nothing is stored: Local runs in the browser, the
 * visitor is anonymous, and no server data is created, so there is nothing to
 * clean up. Preconditions: Playwright's webServer (a production build on
 * `wrangler dev`); the local Supabase stack is not needed for this flow.
 */
import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import { autoSampleSize, computeLumaStats, recommendParams } from "../../src/lib/engines/auto-params";
import { lanczosResize } from "../../src/lib/engines/lanczos";
import { decodePngRgba } from "./helpers/png";

// Anonymous on purpose: Local needs no account, and the flow must hold for everyone.
test.use({ storageState: { cookies: [], origins: [] } });

const FIXTURE = "tests/e2e/fixtures/local-auto-stripes-2048.png";

/** Local Auto's gamma for the given ≤ 512 px RGBA sample, as the app computes it. */
function localGamma(sample: Uint8ClampedArray): number {
  return recommendParams(computeLumaStats(sample), "local").gamma;
}

test.describe("Local Auto comes from the worker's exact sample, never the browser's canvas downscale", () => {
  test("anonymous upload of a fine-stripe PNG with Local → Auto lands → the Brightness slider shows the exact sample's gamma", async ({
    page,
  }) => {
    // Expected: decode the file, downscale it to the analysis size with the Pillow-exact Lanczos port,
    // then the app's own stats and Auto rule — the path the worker takes.
    const bytes = readFileSync(FIXTURE);
    const { width, height, data } = decodePngRgba(bytes, FIXTURE);
    const size = autoSampleSize(width, height);
    const exactGamma = localGamma(lanczosResize(data, width, height, size.width, size.height));

    // Open the enhance page; Local is the default engine.
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "Fix your night photos" })).toBeVisible();

    // Harness sanity: in THIS browser, the canvas downscale (what the fallback samples) must give a
    // different Auto gamma, or a regression to it would pass. Same draw as `sampleImageLuma`.
    const canvasPixels = await page.evaluate(
      async ({ base64, w, h }) => {
        const blob = new Blob([Uint8Array.from(atob(base64), (ch) => ch.charCodeAt(0))], { type: "image/png" });
        const url = URL.createObjectURL(blob);
        try {
          const img = new Image();
          img.src = url;
          await img.decode();
          const canvas = document.createElement("canvas");
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext("2d");
          if (!ctx) throw new Error("no 2D canvas context");
          ctx.drawImage(img, 0, 0, w, h);
          return Array.from(ctx.getImageData(0, 0, w, h).data);
        } finally {
          URL.revokeObjectURL(url);
        }
      },
      { base64: bytes.toString("base64"), w: size.width, h: size.height },
    );
    const canvasGamma = localGamma(Uint8ClampedArray.from(canvasPixels));
    expect(
      Math.abs(canvasGamma - exactGamma),
      `the fixture no longer separates the samplers in this browser (canvas ${String(canvasGamma)}, exact ${String(exactGamma)}); regenerate it as tests/e2e/fixtures/README.md describes`,
    ).toBeGreaterThanOrEqual(0.01);

    // Upload the fixture, retrying until the hydrated island reacts — state, not time. The photo is
    // loaded once "Choose another" shows; Enhance itself waits for Auto, so it is not that signal.
    await expect(async () => {
      await page.getByLabel("Upload an image").setInputFiles(FIXTURE);
      await expect(page.getByRole("button", { name: "Choose another" })).toBeVisible({ timeout: 1500 });
    }).toPass({ timeout: 15_000 });

    // Wait for Auto to land: with Auto on, the button reads "Analyzing photo…" until the sample does.
    await expect(page.getByRole("button", { name: "Enhance", exact: true })).toBeEnabled({ timeout: 30_000 });

    // The slider shows Auto from the exact sample, not from the canvas estimate.
    const brightness = page.getByRole("slider", { name: "Brightness (gamma)" });
    await expect
      .poll(async () => Number(await brightness.getAttribute("aria-valuenow")), {
        message: `Brightness (gamma) should show the exact sample's ${String(exactGamma)}, not the canvas estimate's ${String(canvasGamma)}`,
      })
      .toBeCloseTo(exactGamma, 6);
  });
});
