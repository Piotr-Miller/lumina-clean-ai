---
date: 2026-12-26T00:28:00+01:00
researcher: Claude (Lead)
git_commit: 20c443e
branch: local-auto-deterministic-sample
repository: lumina-clean-ai
topic: "Does a deterministic Auto sample make the Local engine's Auto the same in every browser, and what does it cost?"
tags: [research, auto-params, local-engine, lanczos, web-worker, color-management]
status: complete
last_updated: 2026-12-26
last_updated_by: Claude (Lead)
---

# Research: a deterministic Auto sample for the Local engine

**Date**: 2026-12-26 00:28 CET
**Researcher**: Claude (Lead)
**Git Commit**: 20c443e
**Branch**: local-auto-deterministic-sample
**Repository**: lumina-clean-ai

## Research Question

Local's Auto samples luma through a canvas `drawImage` downscale (`sampleImageLuma`). `maxim-cloud-path` found that on S17-04 this puts Local's Auto gamma on different sides of the highlight guard in two Chromium builds (`context/changes/maxim-cloud-path/frame.md` § Browser parity). The MAXIM path already has a deterministic sampler (`sampleMaximLuma`: a 1:1 read, then the Pillow-exact Lanczos port). Does using it for Local make Auto the same across browsers? What does it cost? And can it run without freezing the page?

## Summary

- **The premise holds, and is wider than the one photo it was registered on.** On the licensed originals, today's canvas sampler gives a different Local Auto gamma in shipped-default Firefox than in Chromium on **5 of 8** tuning photos. On **2** of them (S17-05 and S17-07) Firefox trips the highlight guard and Chromium does not: γ 1.6735 → 1.1 and 1.8 → 1.1.
- **The exact sampler removes that difference on an sRGB display.** Chromium and shipped-default Firefox give the same exact-sample gamma on all 8 originals and the same `clipRatio` on all 8. The decoded bytes are not identical, since the two browsers use different colour engines, but the Auto values are.
- **It does not remove Firefox's display dependence.** With a Display P3 monitor profile, Firefox converts the canvas pixels to the display's space. The exact sample's gamma then moves on 3 of 8 photos (S17-01 1.5386 → 1.498, S17-02 1.0504 → 1.0389, S17-05 1.6495 → 1.5181), with no guard flip. No resampler can fix this; only a decoder and colour engine of our own could.
- **It costs too much for the main thread.**
  - Exact sample, Chromium, this laptop (i7-8665U), median: 275–833 ms on the 8 originals of 8–24 MP. Firefox: 762–3062 ms.
  - Under Chromium CPU throttling ×4, a rough phone stand-in: 1.5–4.5 s.
  - `maxim-cloud-path` Phase 4 review F1 already refused to put this on Local's main thread.
- **It runs in a Web Worker with the same result.** `createImageBitmap(file, { imageOrientation: "from-image" })` plus `OffscreenCanvas` strip reads give the same pixels as the page's `readImageRgba`:
  - **Chromium:** byte for byte on all 8 common JPEGs.
  - **Chromium and Firefox:** the same exact-sample gamma on the 6 originals checked, EXIF orientation 6 included.
- **The cheaper deterministic candidate fails.** An area-weighted (box) average costs about a third as much. On S17-04's common JPEG it puts γ at 1.5703 rather than 1.1: `clipRatio` 0.0047 against the guard's 0.005. That disagrees with the gamma the owner rated in Chrome and with MAXIM's Auto.

## Detailed Findings

### Today's Local sampler and where it is used

- `src/lib/engines/auto-params.client.ts:36` `sampleImageLuma`: `drawImage` to ≤ 512 px with the browser's default smoothing, then `computeLumaStats`.
- `src/components/enhance/EnhanceWorkspace.tsx:200-229`: the analysis effect decodes the object URL, records `sourceDims` (S-18), samples, and with Auto on sets Local, Bread and MAXIM params.
- `EnhanceWorkspace.tsx:231-270`: MAXIM's second analysis. It runs the exact sample on the main thread, only on the MAXIM path with the Cloud engine selected (P4 F1). On failure it keeps the canvas value and sends a Sentry warning (P4 F2). It is supported by `param-panel-helpers.ts:56-79` (`needsMaximSample`, `MaximSample`, `maximAutoStats`) and `tests/param-panel-helpers.test.ts`.
- `EnhanceWorkspace.tsx:568-576`: Local's Enhance button is enabled while the analysis is still running. A click in that window enhances with `LOCAL_DEFAULTS` (γ 1.5, blur 1.2), not Auto. The window is short today and would not be with a slower sample.
- `src/lib/engines/lanczos.ts`: the Pillow-exact port. Its horizontal pass is row-independent and clips to an 8-bit intermediate (`horizontalPass`, `lanczos.ts:108-140`), so it can run one strip at a time and give the same bytes. The tall-image branch (> 100:1, `lanczos.ts:244-247`) resizes vertically first and cannot stream that way.
- `src/lib/engines/canvas-helpers.ts:140-161` `readImageRgba` reads in strips of at most 512 rows. It still holds the whole RGBA image: 96 MB at 24 MP, 192 MB at 48 MP.

### Measurements (all local and free; tuning photos only, never the holdout)

Each run is written by `scripts/spikes/local-auto-sampler.ts`: a summary in `evaluations/` and its raw values in `evaluations/results/`, which the AI review strips from its diff. Each JSON records the sha256 of the spike and of the engine modules it imports, as they were for that run. The spike was edited between runs (flags were added) and once after the last run (the JSON moved to `results/`). A recorded spike hash therefore matches only the version that ran, while the engine-module hashes match `20c443e`.

| Artifact                                                                                                 | Browser and settings                                       | Inputs                   |
| -------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- | ------------------------ |
| [sampler-cost.md](evaluations/sampler-cost.md)                                                           | Chromium 151, CPU ×1 and ×4                                | S-19 common JPEGs (sRGB) |
| [sampler-cost-originals.md](evaluations/sampler-cost-originals.md)                                       | Chromium 151, CPU ×1 and ×4                                | licensed originals       |
| [sampler-cost-firefox.md](evaluations/sampler-cost-firefox.md)                                           | Firefox 153, Playwright's colour management off            | common JPEGs             |
| [sampler-cost-firefox-originals.md](evaluations/sampler-cost-firefox-originals.md)                       | Firefox 153, Playwright's colour management off            | originals                |
| [sampler-cost-firefox-cm-originals.md](evaluations/sampler-cost-firefox-cm-originals.md)                 | Firefox 153, shipped default `gfx.color_management.mode` 2 | originals                |
| [sampler-cost-firefox-cm-display-originals.md](evaluations/sampler-cost-firefox-cm-display-originals.md) | Firefox 153, mode 2, Display P3 display profile            | originals                |

The Display P3 profile for the last run was the ICC profile embedded in `test-photos/licensed/04-phone-whitehouse-iphone13pro.jpg`, extracted with Pillow to a scratch file and passed as `--firefox-display-profile=<path>`.

- **Playwright's Firefox is not a shipped Firefox here.** Its `playwright.cfg` sets `gfx.color_management.mode` 0 ("No ICC color correction … for reproducible screenshots"). With it, Firefox ignores embedded profiles. On the ProPhoto RGB original (S17-03) that moved the exact γ from 1.1881 to 1.4046; Pillow confirms raw versus sRGB-converted medians of 0.1843 and 0.2392. The two mode-0 runs document that artifact; the mode-2 runs are the evidence.
- **The originals' profiles:**
  - S17-01: sRGB IEC61966-2.1
  - S17-02 and S17-04: Display P3
  - S17-03: ProPhoto RGB
  - S17-05: sRGB v4
  - S17-06: DCI-P3 with sRGB transfer, EXIF orientation 6
  - S17-07 and S17-21: Adobe RGB (1998)

  Chromium's canvas data matches Pillow's ICC → sRGB conversion: the medians are equal on the 5 profiled photos checked.

- **Worker parity (scratch diagnostics, scripts not kept):**
  - Chromium, 8 common JPEGs: a worker read via `createImageBitmap` + `OffscreenCanvas` strips hashed the same as the page's `readImageRgba`. The worker read took 152–413 ms.
  - Chromium, Firefox mode 2, and Firefox mode 2 with Display P3, 6 originals: worker exact-sample gamma was the same as the page path in each configuration.
- **Box sampler:** the same gamma as exact on 7 of 8 common JPEGs. On S17-04 it gave 1.5703 against exact's 1.1 (`clipRatio` 0.0047 against 0.0073).
- **E2E fixtures:**
  - `tests/e2e/fixtures/night-rgb.jpg` (128 × 128) and `maxim-exif-gps-2048.jpg`: canvas and exact give the same γ 1.8, so they cannot tell the samplers apart.
  - The licensed S17-04 original in Chromium: canvas `clipRatio` 0.0051, exact 0.0073, both γ 1.1. The two samplers do not differ in gamma there either.

## Code References

- `src/lib/engines/auto-params.client.ts:36-50`: `sampleImageLuma` (canvas).
- `src/lib/engines/auto-params.client.ts:60-64`: `sampleMaximLuma` (exact).
- `src/lib/engines/auto-params.ts:57-102`: `computeLumaStats`; `:108-116` `baseGamma`, with the guards `p95 > 0.85` and `clipRatio > 0.005`.
- `src/lib/engines/lanczos.ts:108-140, 186-219`: the horizontal pass and `resampleInner`.
- `src/lib/engines/canvas-helpers.ts:121-161`: `readImageRgba`.
- `src/components/enhance/EnhanceWorkspace.tsx:150-158, 196-270, 469-478, 565-593, 646-671`: Auto state, both analyses, `applyAuto`, Local's Enhance and the Cloud submit.
- `src/components/enhance/param-panel-helpers.ts:56-79`: the MAXIM-only sample helpers.
- `tests/param-panel-helpers.test.ts`: their tests.
- `tests/e2e/maxim-denoise-path.spec.ts:313-345`: asserts that MAXIM's Auto gamma brightens the result.

## Architecture Insights

- The DOM-free core (`auto-params.ts`, `lanczos.ts`) is unit-tested under vitest's node environment. The DOM seams (`*.client.ts`) are not. A worker fits that split: put the strip-wise resample in a pure module, and keep the worker entry and its client thin.
- The repo has no Web Worker yet and no CSP header, so a Vite module worker (`new Worker(new URL(…, import.meta.url), { type: "module" })`) needs no header change. The E2E serve runs the production build under `wrangler dev`, so an E2E run proves the bundled worker.

## Historical Context (from prior changes)

- `context/changes/maxim-cloud-path/frame.md` § Browser parity: the S17-04 knife edge and the canvas-scaling cause.
- `context/changes/maxim-cloud-path/plan.md`, What We're NOT Doing: "Changing Local's Auto sampler … a separate change (owner decision 2026-12-22)". This change is that separate change.
- `context/changes/maxim-cloud-path/reviews/impl-review-phase-4-419d400.md` F1 and F2: the exact sample blocked the main thread for 488 ms on a 3840 × 2560 photo, so it was kept off Local. Failure keeps the canvas value and sends a Sentry warning.
- `context/changes/maxim-cloud-path/evaluations/parity-app.md`: the exact sample reproduces the rated (owner's Chrome) guard decision on all 8.

## Related Research

- `evaluations/sampler-cost*.md` and `evaluations/results/sampler-cost*.json`: the six measurement runs listed above, numbers only.

## Open Questions

- **Safari / WebKit was not measured.** Playwright's WebKit build needs Ubuntu's `libicu74` and `libjpeg-turbo8`, which this Fedora host does not have, and nothing was installed with sudo.
- **A GPU-accelerated desktop Chrome was not measured.** The owner's Chrome 156 gave S17-04's common JPEG `clipRatio` 0.00576 on canvas, against headless's 0.0046.
- **The cost on a real phone was not measured.** CPU ×4 throttling slows script only, not decoding.
- **48 MP uploads were not measured.** The 1:1 read holds 192 MB.
