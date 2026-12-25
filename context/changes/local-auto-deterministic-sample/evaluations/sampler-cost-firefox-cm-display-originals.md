# local-auto-deterministic-sample — what a deterministic Local Auto sample costs

Measured 2026-12-25T23:26:47.488Z by `scripts/spikes/local-auto-sampler.ts` in firefox 153.0 (Playwright, headless), every request intercepted (no network, no paid call). Inputs: the licensed originals of the eight tuning photos in `test-photos/licensed/`, with their own ICC profiles, never the holdout. Numbers only; raw values and read hashes in `results/sampler-cost-firefox-cm-display-originals.json`.

## Local Auto gamma by sampler

| Photo  | Size      | canvas-low γ (today) | canvas-high γ | exact γ | box γ  | guard low/high/exact/box | clipRatio low / exact / box |
| ------ | --------- | -------------------- | ------------- | ------- | ------ | ------------------------ | --------------------------- |
| S17-01 | 3840×2560 | 1.498                | 1.498         | 1.498   | 1.498  | n/n/n/n                  | 0 / 0 / 0                   |
| S17-02 | 3840×2221 | 1.0504               | 1.0504        | 1.0389  | 1.0389 | n/n/n/n                  | 0 / 0 / 0                   |
| S17-03 | 3840×2560 | 1.2157               | 1.2157        | 1.1881  | 1.1881 | n/n/n/n                  | 0.0002 / 0 / 0              |
| S17-04 | 4032×3024 | 1.1                  | 1.1           | 1.1     | 1.5703 | y/y/y/n                  | 0.0076 / 0.0074 / 0.0048    |
| S17-05 | 3072×4080 | 1.1                  | 1.1           | 1.5181  | 1.5181 | y/y/n/n                  | 0.0057 / 0.001 / 0.0006     |
| S17-06 | 4284×5712 | 1                    | 1             | 1       | 1      | n/n/n/n                  | 0.0011 / 0.0002 / 0.0001    |
| S17-07 | 5145×3431 | 1.1                  | 1.1           | 1.8     | 1.8    | y/y/n/n                  | 0.0058 / 0.0042 / 0.0037    |
| S17-21 | 6016×4000 | 1.7543               | 1.7543        | 1.724   | 1.724  | n/n/n/n                  | 0.0011 / 0.0003 / 0.0001    |

## Time in the page, CPU ×1 (ms; cold first call, then median of 3)

| Photo  | canvas-low | canvas-high | exact read + resample (cold) | exact total (median) | box read + resample (cold) | box total (median) |
| ------ | ---------- | ----------- | ---------------------------- | -------------------- | -------------------------- | ------------------ |
| S17-01 | 7          | 4           | 76 + 902                     | 902                  | 51 + 131                   | 189                |
| S17-02 | 4          | 5           | 82 + 923                     | 907                  | 51 + 126                   | 177                |
| S17-03 | 5          | 4           | 65 + 886                     | 1159                 | 48 + 113                   | 164                |
| S17-04 | 5          | 3           | 61 + 987                     | 910                  | 57 + 121                   | 182                |
| S17-05 | 4          | 3           | 57 + 948                     | 1120                 | 92 + 192                   | 255                |
| S17-06 | 4          | 5           | 149 + 1998                   | 2225                 | 134 + 226                  | 321                |
| S17-07 | 4          | 3           | 112 + 1195                   | 1242                 | 113 + 228                  | 301                |
| S17-21 | 7          | 4           | 150 + 1765                   | 1706                 | 125 + 400                  | 329                |

**Not checked.** One browser build, headless, CPU raster; a GPU-accelerated desktop Chrome, Firefox and Safari were not run. CPU throttling slows script on the main thread, not image decoding, so it is only a rough phone stand-in. The canvas samplers' cost excludes the decode, which the app pays anyway.
