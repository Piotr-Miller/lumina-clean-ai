# maxim-cloud-path — browser recipe parity (plan Phase 1)

Measured 2026-12-22T17:59:09.886Z by `scripts/spikes/maxim-client-parity.ts` in Chromium 151.0.7922.34 (Playwright 1.62.1, headless), every request intercepted (no network, no paid call). Numbers only; the canvas PNGs stay in `test-photos/private/maxim-cloud-path-spike/parity/canvas/`.

**Verdict.** Resampler **FAIL**, gamma **FAIL**. Branch: **stop** — the browser's Auto gamma is not the rated gamma; the plan stops before Phase 4 and the finding goes to the owner and into `frame.md`.

**Rules (plan.md Phase 1, written before the run).** Resampler: mean |Δ| ≤ 0.5 on 0–255 and grain ratio within 0.90–1.10, on all eight. Gamma: max |ΔLUT| ≤ 1, on all eight.

| Photo  | Size      | mean \|Δ\| | max \|Δ\| | Grain rated | Grain canvas | Ratio  | Resampler | γ rated | γ browser | max \|ΔLUT\| | Gamma    |
| ------ | --------- | ---------- | --------- | ----------- | ------------ | ------ | --------- | ------- | --------- | ------------ | -------- |
| S17-01 | 1536×1024 | 0.9289     | 63        | 1.4731      | 1.2407       | 0.8422 | **FAIL**  | 1.5386  | 1.5596    | 2            | **FAIL** |
| S17-02 | 1536×888  | 1.843      | 67        | 1.696       | 1.5533       | 0.9159 | **FAIL**  | 1.0504  | 1.0504    | 0            | pass     |
| S17-03 | 1536×1024 | 2.7561     | 65        | 3.1337      | 2.9771       | 0.95   | **FAIL**  | 1.2018  | 1.2018    | 0            | pass     |
| S17-04 | 1536×1152 | 1.0491     | 39        | 1.2238      | 1.0609       | 0.8669 | **FAIL**  | 1.1     | 1.5703    | 34           | **FAIL** |
| S17-05 | 1152×1536 | 1.1311     | 37        | 1.2819      | 1.1072       | 0.8637 | **FAIL**  | 1.6735  | 1.6735    | 0            | pass     |
| S17-06 | 1152×1536 | 1.4005     | 60        | 2.2347      | 2.0846       | 0.9328 | **FAIL**  | 1       | 1         | 0            | pass     |
| S17-07 | 1536×1024 | 0.7987     | 67        | 0.8714      | 0.9521       | 1.0925 | **FAIL**  | 1.8     | 1.8       | 0            | pass     |
| S17-21 | 1528×1016 | 1.3629     | 84        | 1.3697      | 1.79         | 1.3068 | **FAIL**  | 1.724   | 1.724     | 0            | pass     |

**What was compared.**

- **Resampler.** The common JPEG decoded as the app decodes an upload, redrawn with the canvas calls Phase 4 will use (sRGB context, white fill, `imageSmoothingQuality = "high"`) at the rated input's exact size, encoded as PNG. The reference is the rated input: PIL Lanczos of S-20's sharp-decoded PNG. Grain is the robust σ (1.4826 · MAD) of Rec.709 luma minus its 3 × 3 box mean, before any gamma.
- **Gamma.** The app's own `sampleImageLuma` (bundled from `src/`) on the same decoded image, then `recommendParams(stats, "local")` and `buildGammaLut(γ)`, against the LUT `maxim-denoise.py`'s `gamma_lut` derives from `control-full`. The rated γ came from the owner's Chrome 156 (S-19 Auto records).

**Not checked.** One browser build, headless, with CPU raster: a GPU-accelerated desktop Chrome, Firefox and Safari may scale differently. The redraw is at the rated input's size; for S17-21 that is 1528×1016, while Phase 4's long-edge rule would give 1536×1021. Fidelity is measured against the rated input, not rated again by eye.
