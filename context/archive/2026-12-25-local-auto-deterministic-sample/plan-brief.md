# Deterministic Local Auto sample — Plan Brief

> Full plan: `context/changes/local-auto-deterministic-sample/plan.md`
> Research: `context/changes/local-auto-deterministic-sample/research.md`

## What & Why

Local's Auto reads the photo's brightness through a canvas downscale, and the browser's resampler decides the result. On the eight tuning originals, Chromium and a shipped Firefox give a different Local Auto gamma on 5 of 8 today. On two of them Firefox trips the highlight guard and Chromium does not (S17-05 γ 1.67 → 1.1, S17-07 1.8 → 1.1). This change makes every engine's Auto come from one deterministic sample, which MAXIM already uses.

## Starting Point

- `sampleImageLuma` does a canvas downscale on the main thread for Local, Bread and MAXIM's first values.
- MAXIM then runs a second, exact sample (a 1:1 read plus the Pillow-exact Lanczos port), only when Cloud is on the MAXIM path. It was kept off Local because it blocks the main thread for 0.3–0.8 s on a laptop.

## Desired End State

- **One sample per photo.** Picking a photo starts one exact sample in a Web Worker, and the page stays responsive.
- **Enhance waits.** With Auto on, Enhance shows "Analyzing photo…" until the sample lands, then the sliders show Auto.
- **Same values across browsers.** Chromium and Firefox show the same Local Auto on an sRGB display.
- **A failure never blocks.** It falls back to today's canvas value with a Sentry warning.

## Key Decisions Made

| Decision      | Choice                                                                                                    | Why (1 sentence)                                                                        | Source                                  |
| ------------- | --------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- | --------------------------------------- |
| Sampler       | Exact (1:1 read + Pillow-exact Lanczos), shared by Local, Bread and MAXIM                                 | The only candidate that matched across browsers; the box average flipped S17-04's guard | Research                                |
| Where it runs | Web Worker (`createImageBitmap` + `OffscreenCanvas` strips)                                               | The same pixels as the page's read, without freezing the page                           | Plan (owner 2026-12-26)                 |
| While it runs | Enhance and Bread/MAXIM submit wait with Auto on; Auto off and Sunburst never wait                        | Avoids enhancing with defaults the user never saw                                       | Plan (owner 2026-12-26)                 |
| Promise       | The same Auto in Chromium and Firefox on an sRGB display; not Firefox on a wide-gamut display, not Safari | Firefox converts canvas pixels to the monitor's profile; Safari is unmeasured           | Research (owner 2026-12-26)             |
| Failure       | Canvas fallback + Sentry warning after an error, unsupported APIs or 20 s                                 | Never leaves Enhance disabled; the degradation is visible                               | Plan (assumption shown, not overturned) |
| Memory        | Strip-fed Lanczos, never the whole RGBA image                                                             | A 48 MP photo would otherwise take 192 MB in the worker                                 | Plan                                    |

## Scope

**In scope:**

- strip-fed Lanczos and sampler core;
- the worker and its client;
- the workspace hook, with the Enhance hold and removal of MAXIM's separate analysis;
- one E2E spec.

**Out of scope:**

- a decoder or colour engine of our own;
- ignoring ICC profiles;
- `recommendParams` thresholds;
- moving the enhance itself off the main thread;
- the Bread Convert-to-RGB resubmit (Bread is disabled in production);
- removing `sampleMaximLuma`.

## Architecture / Approach

```
File → useAutoSample → analyzePhoto (client) → Worker: createImageBitmap → OffscreenCanvas strips
                                              → createLanczosDownscaler → computeLumaStats
         timeout / error / unsupported → sampleImageLuma (canvas) + Sentry warning
stats → applyAuto (Local, Bread, MAXIM) → Enhance unblocked
```

The pure core (`lanczos.ts`, `exact-sample.ts`, `auto-params.ts`) is unit-tested in Node. The worker and its client stay thin. The client's tests use a fake worker.

## Phases at a Glance

| Phase                                             | What it delivers                                                         | Key risk                                                                 |
| ------------------------------------------------- | ------------------------------------------------------------------------ | ------------------------------------------------------------------------ |
| 1. Strip-fed exact sample core                    | Streaming Lanczos bit-exact with `lanczosResize`, plus `sampleExactLuma` | Off-by-one in the vertical window across strips                          |
| 2. The worker and its client                      | Worker entry, plus `analyzePhoto` with timeout, cancel and fallback      | Vite worker bundling under the Astro Cloudflare build                    |
| 3. One Auto analysis in the workspace             | `useAutoSample`, the Enhance hold, MAXIM's second analysis removed       | A stale result applied to a newer photo; Enhance stuck disabled          |
| 4. E2E: the browser shows the exact sample's Auto | One spec plus a synthetic fixture that separates the samplers            | Finding a fixture where canvas and exact differ in Playwright's Chromium |

**Prerequisites:**

- The local stack and the served `enhance` function, for the existing E2E specs in 3.7.
- Playwright Chromium and Firefox are installed.

**Estimated effort:** about 2–3 sessions across 4 phases.

## Open Risks & Assumptions

- **Safari and GPU-accelerated Chrome are not measured.** The promise is limited to what was measured.
- **The wait on phones is unmeasured.** CPU ×4 gives 1.5–4.5 s. Manual check 3.9 covers it after the deploy.
- **Firefox on a wide-gamut display still differs.** The gamma moves by up to 0.13 on 3 of 8 photos, with no guard flip, and this is accepted.
- **Users will see slightly different Auto values in Chromium.** That is ≤ 0.03 γ on the tuning originals.

## Success Criteria (Summary)

- In Chromium and Firefox on an sRGB display, a photo gets the same Local Auto gamma.
- Selecting a large photo never freezes the page, and Enhance never runs on values the user did not see.
- A worker failure falls back visibly, with a Sentry warning, and never blocks Enhance.
