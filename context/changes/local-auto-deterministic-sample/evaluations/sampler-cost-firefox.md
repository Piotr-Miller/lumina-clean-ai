# local-auto-deterministic-sample — what a deterministic Local Auto sample costs

Measured 2026-12-25T23:15:35.170Z by `scripts/spikes/local-auto-sampler.ts` in firefox 153.0 (Playwright, headless), every request intercepted (no network, no paid call). Inputs: S-19's full-size common JPEGs of the eight tuning photos (gitignored, never the holdout). Numbers only; raw values and read hashes in `results/sampler-cost-firefox.json`.

## Local Auto gamma by sampler

| Photo  | Size      | canvas-low γ (today) | canvas-high γ | exact γ | box γ  | guard low/high/exact/box | clipRatio low / exact / box |
| ------ | --------- | -------------------- | ------------- | ------- | ------ | ------------------------ | --------------------------- |
| S17-01 | 3840×2560 | 1.5596               | 1.5596        | 1.5386  | 1.5386 | n/n/n/n                  | 0 / 0 / 0                   |
| S17-02 | 3840×2221 | 1.0504               | 1.0504        | 1.0389  | 1.0389 | n/n/n/n                  | 0 / 0 / 0                   |
| S17-03 | 3840×2560 | 1.2157               | 1.2157        | 1.1881  | 1.1881 | n/n/n/n                  | 0.0001 / 0 / 0              |
| S17-04 | 4032×3024 | 1.1                  | 1.1           | 1.1     | 1.5703 | y/y/y/n                  | 0.0074 / 0.0073 / 0.0047    |
| S17-05 | 3072×4080 | 1.1                  | 1.1           | 1.6495  | 1.6495 | y/y/n/n                  | 0.0055 / 0.0009 / 0.0006    |
| S17-06 | 4284×5712 | 1                    | 1             | 1       | 1      | n/n/n/n                  | 0.001 / 0.0002 / 0.0001     |
| S17-07 | 5145×3431 | 1.1                  | 1.1           | 1.8     | 1.8    | y/y/n/n                  | 0.0053 / 0.0039 / 0.0034    |
| S17-21 | 6016×4000 | 1.7543               | 1.7543        | 1.724   | 1.724  | n/n/n/n                  | 0.0011 / 0.0002 / 0.0001    |

## Time in the page, CPU ×1 (ms; cold first call, then median of 3)

| Photo  | canvas-low | canvas-high | exact read + resample (cold) | exact total (median) | box read + resample (cold) | box total (median) |
| ------ | ---------- | ----------- | ---------------------------- | -------------------- | -------------------------- | ------------------ |
| S17-01 | 5          | 3           | 57 + 957                     | 1086                 | 70 + 142                   | 177                |
| S17-02 | 4          | 2           | 59 + 675                     | 762                  | 41 + 94                    | 134                |
| S17-03 | 3          | 3           | 45 + 769                     | 868                  | 50 + 111                   | 150                |
| S17-04 | 3          | 3           | 54 + 907                     | 1411                 | 94 + 174                   | 228                |
| S17-05 | 5          | 4           | 66 + 1192                    | 1067                 | 64 + 132                   | 210                |
| S17-06 | 3          | 4           | 128 + 1586                   | 1949                 | 159 + 295                  | 599                |
| S17-07 | 4          | 8           | 203 + 2052                   | 1842                 | 124 + 238                  | 375                |
| S17-21 | 5          | 4           | 223 + 2558                   | 3062                 | 184 + 348                  | 478                |

**Not checked.** One browser build, headless, CPU raster; a GPU-accelerated desktop Chrome, Firefox and Safari were not run. CPU throttling slows script on the main thread, not image decoding, so it is only a rough phone stand-in. The canvas samplers' cost excludes the decode, which the app pays anyway.
