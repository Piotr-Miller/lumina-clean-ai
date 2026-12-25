# local-auto-deterministic-sample — what a deterministic Local Auto sample costs

Measured 2026-12-25T23:25:20.231Z by `scripts/spikes/local-auto-sampler.ts` in firefox 153.0 (Playwright, headless), every request intercepted (no network, no paid call). Inputs: the licensed originals of the eight tuning photos in `test-photos/licensed/`, with their own ICC profiles, never the holdout. Numbers only; raw values and read hashes in `results/sampler-cost-firefox-cm-originals.json`.

## Local Auto gamma by sampler

| Photo  | Size      | canvas-low γ (today) | canvas-high γ | exact γ | box γ  | guard low/high/exact/box | clipRatio low / exact / box |
| ------ | --------- | -------------------- | ------------- | ------- | ------ | ------------------------ | --------------------------- |
| S17-01 | 3840×2560 | 1.5596               | 1.5596        | 1.5386  | 1.5386 | n/n/n/n                  | 0 / 0 / 0                   |
| S17-02 | 3840×2221 | 1.0504               | 1.0504        | 1.0504  | 1.0389 | n/n/n/n                  | 0 / 0 / 0                   |
| S17-03 | 3840×2560 | 1.2157               | 1.2157        | 1.1881  | 1.1881 | n/n/n/n                  | 0.0002 / 0 / 0              |
| S17-04 | 4032×3024 | 1.1                  | 1.1           | 1.1     | 1.5703 | y/y/y/n                  | 0.0074 / 0.0073 / 0.0046    |
| S17-05 | 3072×4080 | 1.1                  | 1.1           | 1.6495  | 1.6495 | y/y/n/n                  | 0.0057 / 0.001 / 0.0006     |
| S17-06 | 4284×5712 | 1                    | 1             | 1       | 1      | n/n/n/n                  | 0.001 / 0.0002 / 0.0001     |
| S17-07 | 5145×3431 | 1.1                  | 1.1           | 1.8     | 1.8    | y/y/n/n                  | 0.0055 / 0.0039 / 0.0035    |
| S17-21 | 6016×4000 | 1.7543               | 1.7543        | 1.724   | 1.724  | n/n/n/n                  | 0.0011 / 0.0002 / 0.0001    |

## Time in the page, CPU ×1 (ms; cold first call, then median of 3)

| Photo  | canvas-low | canvas-high | exact read + resample (cold) | exact total (median) | box read + resample (cold) | box total (median) |
| ------ | ---------- | ----------- | ---------------------------- | -------------------- | -------------------------- | ------------------ |
| S17-01 | 5          | 4           | 55 + 855                     | 755                  | 49 + 101                   | 161                |
| S17-02 | 3          | 4           | 72 + 692                     | 824                  | 45 + 108                   | 156                |
| S17-03 | 4          | 4           | 45 + 713                     | 999                  | 61 + 132                   | 219                |
| S17-04 | 4          | 4           | 72 + 1031                    | 1047                 | 70 + 180                   | 206                |
| S17-05 | 3          | 3           | 55 + 880                     | 959                  | 73 + 149                   | 218                |
| S17-06 | 4          | 4           | 140 + 1848                   | 2473                 | 129 + 223                  | 380                |
| S17-07 | 4          | 4           | 132 + 1440                   | 1496                 | 84 + 162                   | 257                |
| S17-21 | 3          | 3           | 138 + 2083                   | 2254                 | 149 + 223                  | 334                |

**Not checked.** One browser build, headless, CPU raster; a GPU-accelerated desktop Chrome, Firefox and Safari were not run. CPU throttling slows script on the main thread, not image decoding, so it is only a rough phone stand-in. The canvas samplers' cost excludes the decode, which the app pays anyway.
