# local-auto-deterministic-sample — what a deterministic Local Auto sample costs

Measured 2026-12-25T23:21:39.144Z by `scripts/spikes/local-auto-sampler.ts` in chromium 151.0.7922.34 (Playwright, headless), every request intercepted (no network, no paid call). Inputs: the licensed originals of the eight tuning photos in `test-photos/licensed/`, with their own ICC profiles, never the holdout. Numbers only; raw values and read hashes in `results/sampler-cost-originals.json`.

## Local Auto gamma by sampler

| Photo  | Size      | canvas-low γ (today) | canvas-high γ | exact γ | box γ  | guard low/high/exact/box | clipRatio low / exact / box |
| ------ | --------- | -------------------- | ------------- | ------- | ------ | ------------------------ | --------------------------- |
| S17-01 | 3840×2560 | 1.5596               | 1.5596        | 1.5386  | 1.5386 | n/n/n/n                  | 0 / 0 / 0                   |
| S17-02 | 3840×2221 | 1.0504               | 1.0504        | 1.0504  | 1.0389 | n/n/n/n                  | 0 / 0 / 0                   |
| S17-03 | 3840×2560 | 1.1881               | 1.1881        | 1.1881  | 1.1881 | n/n/n/n                  | 0 / 0 / 0                   |
| S17-04 | 4032×3024 | 1.1                  | 1.1           | 1.1     | 1.5703 | y/y/y/n                  | 0.0051 / 0.0073 / 0.0046    |
| S17-05 | 3072×4080 | 1.6735               | 1.6735        | 1.6495  | 1.6495 | n/n/n/n                  | 0.0008 / 0.001 / 0.0006     |
| S17-06 | 4284×5712 | 1                    | 1             | 1       | 1      | n/n/n/n                  | 0.0001 / 0.0002 / 0.0001    |
| S17-07 | 5145×3431 | 1.8                  | 1.8           | 1.8     | 1.8    | n/n/n/n                  | 0.0018 / 0.0039 / 0.0035    |
| S17-21 | 6016×4000 | 1.724                | 1.724         | 1.724   | 1.724  | n/n/n/n                  | 0.0001 / 0.0002 / 0.0001    |

## Time in the page, CPU ×1 (ms; cold first call, then median of 3)

| Photo  | canvas-low | canvas-high | exact read + resample (cold) | exact total (median) | box read + resample (cold) | box total (median) |
| ------ | ---------- | ----------- | ---------------------------- | -------------------- | -------------------------- | ------------------ |
| S17-01 | 179.8      | 6.5         | 251.4 + 469.1                | 548.2                | 68.2 + 115.8               | 163.3              |
| S17-02 | 216.2      | 4.2         | 107.4 + 616.7                | 647                  | 93.3 + 207.7               | 204.8              |
| S17-03 | 67.3       | 5.8         | 302.8 + 418.5                | 456.5                | 70 + 86.4                  | 146.5              |
| S17-04 | 47.7       | 9.8         | 432.9 + 440.3                | 926                  | 385.7 + 100.9              | 400.4              |
| S17-05 | 39.9       | 4.9         | 148.6 + 396.6                | 487                  | 69.3 + 99.7                | 180.5              |
| S17-06 | 475.5      | 6           | 548.7 + 776.2                | 1362.5               | 500.6 + 160.3              | 653.8              |
| S17-07 | 279.9      | 3.9         | 154.9 + 607.6                | 674.9                | 106 + 120.9                | 232.7              |
| S17-21 | 207        | 4.2         | 740.1 + 679.9                | 923.8                | 191.7 + 262.6              | 407.8              |

## Time in the page, CPU ×4 (ms; cold first call, then median of 3)

| Photo  | canvas-low | canvas-high | exact read + resample (cold) | exact total (median) | box read + resample (cold) | box total (median) |
| ------ | ---------- | ----------- | ---------------------------- | -------------------- | -------------------------- | ------------------ |
| S17-01 | 527.8      | 20.1        | 900.4 + 2599.7               | 2009                 | 328.8 + 523.1              | 752.8              |
| S17-02 | 855.7      | 18.3        | 385.4 + 2083.8               | 1562.5               | 240.1 + 407.2              | 658.6              |
| S17-03 | 214        | 17.1        | 850 + 1334                   | 1620.6               | 266.4 + 499.2              | 686.9              |
| S17-04 | 216.6      | 45.8        | 1853.1 + 1850.8              | 3437.2               | 1732.2 + 419               | 1964.8             |
| S17-05 | 145.1      | 22.8        | 547.6 + 2165.5               | 2028.1               | 370.6 + 439.6              | 879.9              |
| S17-06 | 2074.5     | 30.3        | 1956.2 + 3134.8              | 5403.3               | 1823.9 + 636.9             | 3220.6             |
| S17-07 | 1608.2     | 20.1        | 944 + 3249.8                 | 3944.7               | 596.6 + 656.6              | 1248               |
| S17-21 | 1319.3     | 23.9        | 4360.7 + 4360.6              | 5529.9               | 823.8 + 793                | 1873.7             |

**Not checked.** One browser build, headless, CPU raster; a GPU-accelerated desktop Chrome, Firefox and Safari were not run. CPU throttling slows script on the main thread, not image decoding, so it is only a rough phone stand-in. The canvas samplers' cost excludes the decode, which the app pays anyway.
