# local-auto-deterministic-sample — what a deterministic Local Auto sample costs

Measured 2026-12-25T23:14:26.901Z by `scripts/spikes/local-auto-sampler.ts` in chromium 151.0.7922.34 (Playwright, headless), every request intercepted (no network, no paid call). Inputs: S-19's full-size common JPEGs of the eight tuning photos (gitignored, never the holdout). Numbers only; raw values and read hashes in `results/sampler-cost.json`.

## Local Auto gamma by sampler

| Photo  | Size      | canvas-low γ (today) | canvas-high γ | exact γ | box γ  | guard low/high/exact/box | clipRatio low / exact / box |
| ------ | --------- | -------------------- | ------------- | ------- | ------ | ------------------------ | --------------------------- |
| S17-01 | 3840×2560 | 1.5596               | 1.5596        | 1.5386  | 1.5386 | n/n/n/n                  | 0 / 0 / 0                   |
| S17-02 | 3840×2221 | 1.0504               | 1.0504        | 1.0389  | 1.0389 | n/n/n/n                  | 0 / 0 / 0                   |
| S17-03 | 3840×2560 | 1.2018               | 1.2018        | 1.1881  | 1.1881 | n/n/n/n                  | 0 / 0 / 0                   |
| S17-04 | 4032×3024 | 1.5703               | 1.5703        | 1.1     | 1.5703 | n/n/y/n                  | 0.0046 / 0.0073 / 0.0047    |
| S17-05 | 3072×4080 | 1.6735               | 1.6735        | 1.6495  | 1.6495 | n/n/n/n                  | 0.0008 / 0.0009 / 0.0006    |
| S17-06 | 4284×5712 | 1                    | 1             | 1       | 1      | n/n/n/n                  | 0.0001 / 0.0002 / 0.0001    |
| S17-07 | 5145×3431 | 1.8                  | 1.8           | 1.8     | 1.8    | n/n/n/n                  | 0.0018 / 0.0039 / 0.0034    |
| S17-21 | 6016×4000 | 1.724                | 1.724         | 1.724   | 1.724  | n/n/n/n                  | 0.0001 / 0.0002 / 0.0001    |

## Time in the page, CPU ×1 (ms; cold first call, then median of 3)

| Photo  | canvas-low | canvas-high | exact read + resample (cold) | exact total (median) | box read + resample (cold) | box total (median) |
| ------ | ---------- | ----------- | ---------------------------- | -------------------- | -------------------------- | ------------------ |
| S17-01 | 55.9       | 4           | 140.5 + 322.9                | 386.8                | 69.4 + 74.8                | 125.9              |
| S17-02 | 74.3       | 3.3         | 43.5 + 272                   | 326.4                | 46.2 + 77.5                | 115.3              |
| S17-03 | 140.2      | 4.4         | 159.6 + 303.1                | 526.7                | 81.1 + 105.4               | 186.4              |
| S17-04 | 57.2       | 5.3         | 202.9 + 457                  | 512.7                | 90.5 + 103.5               | 283.2              |
| S17-05 | 95.1       | 6.3         | 207.7 + 462.8                | 571.9                | 86 + 124.7                 | 231.3              |
| S17-06 | 248.7      | 4.7         | 231.4 + 718                  | 883.3                | 146.1 + 156                | 336.5              |
| S17-07 | 197.2      | 5.6         | 192.5 + 634.8                | 929.4                | 228.5 + 232.4              | 274.9              |
| S17-21 | 141.8      | 4.1         | 451.8 + 768.6                | 940.7                | 183 + 183.7                | 339.1              |

## Time in the page, CPU ×4 (ms; cold first call, then median of 3)

| Photo  | canvas-low | canvas-high | exact read + resample (cold) | exact total (median) | box read + resample (cold) | box total (median) |
| ------ | ---------- | ----------- | ---------------------------- | -------------------- | -------------------------- | ------------------ |
| S17-01 | 333.7      | 21.1        | 697.4 + 1303.2               | 1677.7               | 331.1 + 408.3              | 648.6              |
| S17-02 | 351.8      | 13.4        | 215.2 + 1172.7               | 1564.9               | 250.8 + 297.9              | 570.6              |
| S17-03 | 336.7      | 16.4        | 672.4 + 2613.4               | 1625.4               | 240 + 288.8                | 576.3              |
| S17-04 | 258.7      | 18          | 570.9 + 1614.5               | 2052.3               | 363.2 + 431.7              | 835.6              |
| S17-05 | 293.3      | 20.6        | 694.7 + 1679.6               | 2055.4               | 347.8 + 413.6              | 839.4              |
| S17-06 | 906.6      | 22.3        | 901.9 + 3048.4               | 3533.1               | 537.7 + 828.3              | 1381.6             |
| S17-07 | 640.1      | 16          | 497.7 + 2110                 | 2996                 | 486 + 576.2                | 1017.4             |
| S17-21 | 496        | 15          | 1561.5 + 3193.5              | 4127.1               | 677.4 + 746.6              | 1085.5             |

**Not checked.** One browser build, headless, CPU raster; a GPU-accelerated desktop Chrome, Firefox and Safari were not run. CPU throttling slows script on the main thread, not image decoding, so it is only a rough phone stand-in. The canvas samplers' cost excludes the decode, which the app pays anyway.
