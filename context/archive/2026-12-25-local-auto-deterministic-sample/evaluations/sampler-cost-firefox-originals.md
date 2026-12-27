# local-auto-deterministic-sample — what a deterministic Local Auto sample costs

Measured 2026-12-25T23:22:51.764Z by `scripts/spikes/local-auto-sampler.ts` in firefox 153.0 (Playwright, headless), every request intercepted (no network, no paid call). Inputs: the licensed originals of the eight tuning photos in `test-photos/licensed/`, with their own ICC profiles, never the holdout. Numbers only; raw values and read hashes in `results/sampler-cost-firefox-originals.json`.

## Local Auto gamma by sampler

| Photo  | Size      | canvas-low γ (today) | canvas-high γ | exact γ | box γ  | guard low/high/exact/box | clipRatio low / exact / box |
| ------ | --------- | -------------------- | ------------- | ------- | ------ | ------------------------ | --------------------------- |
| S17-01 | 3840×2560 | 1.5596               | 1.5596        | 1.5386  | 1.5386 | n/n/n/n                  | 0 / 0 / 0                   |
| S17-02 | 3840×2221 | 1.0504               | 1.0504        | 1.0389  | 1.0389 | n/n/n/n                  | 0 / 0 / 0                   |
| S17-03 | 3840×2560 | 1.4594               | 1.4594        | 1.4046  | 1.4046 | n/n/n/n                  | 0.0001 / 0 / 0              |
| S17-04 | 4032×3024 | 1.1                  | 1.1           | 1.1     | 1.5703 | y/y/y/n                  | 0.0076 / 0.0074 / 0.0048    |
| S17-05 | 3072×4080 | 1.1                  | 1.1           | 1.6495  | 1.6495 | y/y/n/n                  | 0.0057 / 0.001 / 0.0006     |
| S17-06 | 4284×5712 | 1                    | 1             | 1       | 1      | n/n/n/n                  | 0.0011 / 0.0002 / 0.0001    |
| S17-07 | 5145×3431 | 1.1                  | 1.1           | 1.8     | 1.8    | y/y/n/n                  | 0.006 / 0.0044 / 0.0038     |
| S17-21 | 6016×4000 | 1.5887               | 1.5887        | 1.5643  | 1.5643 | n/n/n/n                  | 0.0011 / 0.0002 / 0.0001    |

## Time in the page, CPU ×1 (ms; cold first call, then median of 3)

| Photo  | canvas-low | canvas-high | exact read + resample (cold) | exact total (median) | box read + resample (cold) | box total (median) |
| ------ | ---------- | ----------- | ---------------------------- | -------------------- | -------------------------- | ------------------ |
| S17-01 | 8          | 6           | 80 + 1013                    | 1019                 | 92 + 231                   | 361                |
| S17-02 | 7          | 6           | 128 + 1044                   | 1303                 | 80 + 188                   | 295                |
| S17-03 | 7          | 4           | 62 + 1121                    | 1010                 | 106 + 191                  | 284                |
| S17-04 | 9          | 9           | 148 + 1885                   | 1849                 | 113 + 237                  | 310                |
| S17-05 | 5          | 15          | 84 + 1460                    | 1100                 | 87 + 212                   | 281                |
| S17-06 | 8          | 6           | 155 + 2396                   | 2155                 | 143 + 308                  | 391                |
| S17-07 | 3          | 3           | 130 + 1383                   | 1419                 | 80 + 160                   | 270                |
| S17-21 | 4          | 3           | 138 + 1720                   | 2493                 | 159 + 449                  | 482                |

**Not checked.** One browser build, headless, CPU raster; a GPU-accelerated desktop Chrome, Firefox and Safari were not run. CPU throttling slows script on the main thread, not image decoding, so it is only a rough phone stand-in. The canvas samplers' cost excludes the decode, which the app pays anyway.
