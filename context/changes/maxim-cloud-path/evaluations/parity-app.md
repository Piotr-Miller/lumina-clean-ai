# maxim-cloud-path — the app's MAXIM redraw and sampler against the rated inputs (plan Phase 4, check 4.7)

Measured 2026-12-22T19:52:04.118Z by `scripts/spikes/maxim-client-parity.ts --app` in Chromium 151.0.7922.34 (Playwright 1.62.1, headless), every request intercepted (no network, no paid call). Numbers only; the PNGs stay in `test-photos/private/maxim-cloud-path-spike/parity/app/`.

**Verdict.** Resampler **PASS**, gamma **PASS**: check 4.7 **PASS**.

**Rules (plan.md Phase 4, owner decision 2026-12-22, written before this run).** Resampler, unchanged from Phase 1: mean |Δ| ≤ 0.5 on 0–255 and grain ratio within 0.90–1.10, on all eight. Gamma, revised: max |ΔLUT| ≤ 2, and the highlight-guard decision (`clipRatio > 0.005`) the same as the rated stats', on all eight.

| Photo  | Size      | Identical values  | mean \|Δ\| | max \|Δ\| | Grain ratio | Resampler | γ rated | γ app  | max \|ΔLUT\| | Guard rated | Guard app | Gamma | Sample ms | Redraw ms |
| ------ | --------- | ----------------- | ---------- | --------- | ----------- | --------- | ------- | ------ | ------------ | ----------- | --------- | ----- | --------- | --------- |
| S17-01 | 1536×1024 | 4718592 / 4718592 | 0          | 0         | 1           | pass      | 1.5386  | 1.5386 | 0            | no          | no        | pass  | 1484.5    | 1695.1    |
| S17-02 | 1536×888  | 4091904 / 4091904 | 0          | 0         | 1           | pass      | 1.0504  | 1.0389 | 2            | no          | no        | pass  | 1078.6    | 1657.2    |
| S17-03 | 1536×1024 | 4718592 / 4718592 | 0          | 0         | 1           | pass      | 1.2018  | 1.1881 | 2            | no          | no        | pass  | 1368.7    | 1956.2    |
| S17-04 | 1536×1152 | 5308416 / 5308416 | 0          | 0         | 1           | pass      | 1.1     | 1.1    | 0            | yes         | yes       | pass  | 1217.4    | 1416.7    |
| S17-05 | 1152×1536 | 5308416 / 5308416 | 0          | 0         | 1           | pass      | 1.6735  | 1.6495 | 2            | no          | no        | pass  | 842.4     | 777.9     |
| S17-06 | 1152×1536 | 5308416 / 5308416 | 0          | 0         | 1           | pass      | 1       | 1      | 0            | no          | no        | pass  | 1400.6    | 1670.5    |
| S17-07 | 1536×1024 | 4718592 / 4718592 | 0          | 0         | 1           | pass      | 1.8     | 1.8    | 0            | no          | no        | pass  | 1239.7    | 901.8     |
| S17-21 | 1528×1016 | 4657344 / 4657344 | 0          | 0         | 1           | pass      | 1.724   | 1.724  | 0            | no          | no        | pass  | 1278      | 1141.9    |

**What was compared.**

- **Resampler.** The common JPEG decoded as the app decodes an upload, then the app's own `drawMaximPng` (bundled from `src/`): a 1:1 read in strips of at most 512 rows, the Pillow-exact Lanczos port, `putImageData` and a PNG encode, at the rated input's exact size. The reference is the rated input: PIL Lanczos of S-20's sharp-decoded PNG.
- **Gamma.** The app's own `sampleMaximLuma` (the same strip read, then the Lanczos port to the ≤ 512 px size `sampleImageLuma` picks), then `recommendMaximGamma` and `buildGammaLut`, against the LUT `maxim-denoise.py`'s `gamma_lut` derives from `control-full`. The guard columns say whether `clipRatio > 0.005`: rated from the S-19 Auto records (the owner's Chrome), app from this run.
- **Time.** Measured in the page with `performance.now()` around each call, headless with CPU raster, on this machine; a phone is slower.

**Not checked.** One browser build, headless. The redraw is at the rated input's size; for S17-21 that is 1528×1016, while `maximUploadSize` gives 1536×1022 (short side rounded up). Fidelity is measured against the rated input, not rated again by eye.
