# Deterministic Local Auto sample — Implementation Plan

## Overview

The Local engine's Auto samples luma through a canvas `drawImage` downscale, whose result depends on the browser's resampler. Measured on the eight tuning photos' licensed originals, shipped-default Firefox and Chromium today give Local a different Auto gamma on 5 of 8, and Firefox trips the highlight guard on 2 that Chromium does not (S17-05 γ 1.6735 → 1.1, S17-07 1.8 → 1.1).

This change moves every Auto sample to the deterministic one MAXIM already uses: a 1:1 read, then the Pillow-exact Lanczos port. It is computed in a Web Worker, so the page never freezes, and it is fed to Local, Bread and MAXIM alike. While it is computed with Auto on, Enhance waits.

## Current State Analysis

- **Local, Bread and MAXIM** take their first Auto values from `sampleImageLuma` (`src/lib/engines/auto-params.client.ts:36`). It runs in the analysis effect at `src/components/enhance/EnhanceWorkspace.tsx:200-229`. That is canvas scaling, and the browser picks the resampler.
- **MAXIM's second analysis.** MAXIM runs `sampleMaximLuma` on the main thread (`EnhanceWorkspace.tsx:231-270`), only on the MAXIM path with the Cloud engine selected (`maxim-cloud-path` P4 F1, because it blocked the main thread for 488 ms on a 3840 × 2560 photo). Until it lands, and if it fails, MAXIM keeps the canvas value (P4 F2). The helpers are `needsMaximSample`, `MaximSample` and `maximAutoStats` (`src/components/enhance/param-panel-helpers.ts:56-79`), tested in `tests/param-panel-helpers.test.ts`.
- **Local's Enhance does not wait.** The button (`EnhanceWorkspace.tsx:568-576`) is enabled while the analysis runs. A click in that window enhances with `LOCAL_DEFAULTS`. The window is short today; with a ~1 s sample it would not be. Origin: code.
- **The Lanczos port can run one strip at a time** (`src/lib/engines/lanczos.ts`). It is bit-exact with Pillow 12.3 (`tests/lanczos.test.ts`). Its horizontal pass is row-independent and clips to an 8-bit intermediate, so a strip-wise horizontal pass gives the same bytes. The tall-image branch (> 100:1, `lanczos.ts:244-247`) resizes vertically first and cannot. Origin: code, Pillow's algorithm.
- **Measured** (`research.md`, `evaluations/sampler-cost*.md`):
  - On an sRGB display, the exact sample's gamma is identical in Chromium 151 and shipped-default Firefox 153 on all 8 originals.
  - With a Display P3 display profile, Firefox converts canvas pixels to the display's space, and the gamma moves on 3 of 8 (up to 0.13), with no guard flip. No resampler can change that.
  - **Cost:** 275–833 ms in Chromium on this laptop, 762–3062 ms in Firefox, and 1.5–4.5 s under CPU ×4.
  - **Worker parity:** a worker read (`createImageBitmap` + `OffscreenCanvas` strips) gave the page's pixels byte for byte on 8 photos in Chromium, and the page's gamma on 6 originals in both browsers.

### Carried from predecessor

| Item                                                                            | Source (path + finding)                                                              | Disposition                                                   | Addressed in |
| ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ | ------------------------------------------------------------- | ------------ |
| "Changing Local's Auto sampler … a separate change (owner decision 2026-12-22)" | `context/changes/maxim-cloud-path/plan.md`, What We're NOT Doing                     | carried forward                                               | Phases 1–3   |
| The exact sample must not block the main thread for Local users                 | `context/changes/maxim-cloud-path/reviews/impl-review-phase-4-419d400.md` F1 (FIXED) | resolved; kept as a constraint: the sample runs in a worker   | Phase 2      |
| A failed exact sample keeps the canvas value and reports it                     | `…/impl-review-phase-4-419d400.md` F2 (FIXED)                                        | resolved; the same rule becomes the fallback for every engine | Phases 2–3   |
| Shared cloud-spec teardown, Vault preflight, per-thumb slider names             | `context/changes/maxim-cloud-path/follow-ups/review-fixes.md` #1–#3                  | resolved by `cloud-e2e-teardown-guards` (archived 2026-12-25) | —            |

Lessons: 39 of 41 ledger entries are tagged `plan` or `all`. I read the 11 whose context covers this change:

- a change's own cited evidence can be defective (measure the premise);
- a best-effort integration that degrades silently;
- a check that cannot say what it found;
- a guard metric that only exists on success;
- writing a fact leaves pointers stale;
- a fixture that fails to reproduce a defect;
- a self-justifying comment;
- binding evidence to a branch SHA;
- an offline eval is not a live probe;
- Astro 6 dev SSR runs in workerd, so keep assets-first routing;
- verify islands under `wrangler dev`, not `npm run dev`. A new Vite worker bundle is that kind of change.

The other 28 concern Supabase, Realtime, Edge Functions, CI images, the AI reviewer or structured output.

## Definitions

| Term                             | Decided meaning                                                                                                                                                                                                                                                                                                                                                   | Origin                                                                                                                               | On degenerate data                                                                                                                                                                                             | Verified by  |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------ |
| Deterministic Auto sample        | Auto's luma stats come from the decoded pixels, read 1:1 in strips and downscaled to the ≤ 512 px analysis size by the Pillow-exact Lanczos port, never by a browser resampler. Promised: the same Auto in Chromium and Firefox on an sRGB display. Not promised: Firefox on a wide-gamut display (it converts to the display's profile) and Safari (unmeasured). | user (owner 2026-12-26, "Kontynuuj, węższa obietnica")                                                                               | ≤ 512 px: no downscale, the 1:1 pixels. Over 100:1 tall: the full-buffer path. EXIF orientation: upright, as displayed. Alpha: composited onto white first.                                                    | 1.1–1.3, 4.1 |
| Enhance waits for Auto           | While Auto is on and the current photo's sample has not landed, Local's Enhance and Process with Cloud AI on Bread and MAXIM are disabled and show "Analyzing photo…", and so is Try again after a failed Cloud job on those paths (owner decision 2026-12-26, review F3). With Auto off nothing waits. Sunburst takes no parameters and never waits.             | user (owner 2026-12-26 chose "Worker, Enhance czeka"; the Auto-off and Sunburst scope was shown as an assumption and not overturned) | Auto turned off mid-analysis: the button frees at once; the late sample sets stats only. Start over or a new photo mid-analysis: the old request is cancelled, and a late result for another photo is dropped. | 2.1, 3.1     |
| Fallback                         | If the worker cannot start (no `Worker`, `OffscreenCanvas` or `createImageBitmap`), fails, or has not answered in 20 s, Auto uses today's canvas sample. Once the fallback has run, a Sentry warning names the reason, what the fallback gave, the integer size and the consequence (owner decision 2026-12-26, review F4), and Enhance frees.                    | user (shown as an assumption 2026-12-26, not overturned); the 20 s is this plan's                                                    | The fallback itself throws: params stay as they are (today's behaviour), Enhance frees, and the warning says no Auto came of it.                                                                               | 2.1, 3.1     |
| Slider moved during the analysis | With Auto on, a slider the user moves while the sample runs keeps its value when the sample lands; Auto sets the other sliders. Turning Auto on clears every such override, before or after the sample lands; with Auto on, so does accepting a new photo.                                                                                                        | user (owner decision 2026-12-26, review F2: "Zostaw przesunięty")                                                                    | Auto off when the sample lands: nothing changes. Auto turned on before it lands: the landing applies Auto to every slider (review F3).                                                                         | 3.1          |

## Desired End State

- **One sample per photo.** Selecting a photo starts one exact sample in a worker. The page stays responsive.
- **While Auto is on,** Enhance (or Process with Cloud AI on Bread or MAXIM) shows "Analyzing photo…" until the sample lands. Then the sliders show Auto for that sample, except a slider the user moved meanwhile, which keeps its value (owner decision 2026-12-26, review F2).
- **Local, Bread and MAXIM** all read Auto from that one sample. MAXIM's second, main-thread analysis is gone.
- **On S17-05 and S17-07,** Firefox and Chromium show the same Local Auto gamma.
- **A worker failure** falls back to the canvas sample, with a Sentry warning, and never leaves Enhance disabled.

### Key Discoveries:

- `lanczos.ts` `horizontalPass` is row-independent with an 8-bit intermediate, so the strip-wise pass is bit-exact. The vertical pass needs every intermediate row the vertical coefficients name.
- The worker's `createImageBitmap(file, { imageOrientation: "from-image" })` plus `OffscreenCanvas` (`colorSpace: "srgb"`, white fill, smoothing off) reproduced `readImageRgba`'s bytes in Chromium. Without `"from-image"` an EXIF-rotated photo (`06`, tag 6) would sample sideways.
- Playwright's Firefox build disables ICC correction (`gfx.color_management.mode` 0 in its `playwright.cfg`). Any cross-browser check must launch Firefox with mode 2 to represent a shipped Firefox.
- The app has no CSP header and no worker yet. A Vite module worker (`new Worker(new URL("./x.ts", import.meta.url), { type: "module" })`) is emitted into `dist/client/_astro/` by the Astro build.
- The E2E fixtures `night-rgb.jpg` and `maxim-exif-gps-2048.jpg`, and the licensed S17-04 original, give the same gamma from both samplers in Playwright's Chromium. A browser test of this change needs a new fixture that separates them.

## What We're NOT Doing

- Making Auto identical for Firefox on a wide-gamut display, or in Safari. That would need a JPEG decoder and colour engine of our own (owner decision 2026-12-26).
- Ignoring embedded ICC profiles. Auto would then be computed on colours other than the ones the user sees: S17-03 (ProPhoto RGB) goes from γ 1.19 to 1.40.
- Changing `recommendParams`, its thresholds or the slider ranges.
- Moving the Local enhance itself, MAXIM's PNG upload redraw (`drawMaximPng`) or the chroma post-pass off the main thread.
- Holding the Bread Convert-to-RGB resubmit (`EnhanceWorkspace.tsx:296-306`) for the new file's analysis. Bread is disabled in production, and that path keeps today's behaviour.
- Removing `sampleMaximLuma`. The app stops calling it, but `scripts/spikes/maxim-client-parity.ts --app` still measures it for `maxim-cloud-path`.
- A cheaper sampler. The box average put S17-04 on the other side of the guard.

## Implementation Approach

1. Build the exact sample as a DOM-free, strip-fed core and prove it bit-exact against the existing whole-image path.
2. Wrap it in a thin worker, with a client that owns cancellation, the timeout and the fallback, tested with an injected fake worker.
3. Swap the workspace's two analyses for one hook, and hold Enhance while it runs.
4. Prove in a real browser that the slider shows the exact sample's value.

## Critical Implementation Details

- **State sequencing.**
  - A sample result must be keyed to the photo it was requested for. Results arrive after a new photo, Start over or Convert-to-RGB may have replaced the source, and a result for another photo is dropped.
  - Only the analysis that matches the current photo may set params. It may do so only while Auto is on: the same `autoOnRef` read the effect uses today.
  - The params must be set before the waiting state clears, so Enhance never fires with the previous values.
- **Performance constraints.**
  - The worker must not hold the whole RGBA image. Each strip goes through the horizontal pass and is dropped, so memory is one strip plus a ≤ 512-px-wide intermediate. A 48 MP upload would otherwise take 192 MB of typed array on a phone.
  - The worker is created lazily, on the first photo. It is terminated on cancel, which also stops its computation, and recreated on the next request.

## Phase 1: Strip-fed exact sample core

### Overview

A DOM-free downscaler that takes rows in strips and returns the same bytes as `lanczosResize`, and a sampler that turns strips into Auto stats.

### Changes Required:

#### 1. Strip-wise Lanczos

**File**: `src/lib/engines/lanczos.ts`

**Intent**: Add a streaming form of the Pillow-exact resize, so a caller can feed rows a strip at a time and never hold the full image.

**Contract**:

- Signature: `createLanczosDownscaler(width, height, outWidth, outHeight)` returns `{ push(rows: ArrayLike<number>, rowCount: number): void; finish(): Uint8ClampedArray<ArrayBuffer> }`. Rows are RGBA and arrive top to bottom.
- `finish()` equals `lanczosResize` of the concatenated rows byte for byte, for every shape: both passes, horizontal only, vertical only, no change, and the over-100:1 tall branch, which may buffer internally.
- It rejects pushes past `height`, a wrong strip length, and a `finish()` before every row has arrived.
- `lanczosResize` itself is unchanged.

#### 2. Analysis size in the pure core

**File**: `src/lib/engines/auto-params.ts`

**Intent**: Move the ≤ 512 px analysis-size rule out of the DOM wrapper, so the worker, the canvas fallback and MAXIM's sampler share one definition.

**Contract**: `export function autoSampleSize(width, height): { width; height }`. It has the same arithmetic as `sampleSize` in `auto-params.client.ts:20-23`, which then imports it.

#### 3. Exact sample from strips

**File**: `src/lib/engines/exact-sample.ts`

**Intent**: Turn a strip reader into `LumaStats` with the downscaler. This is the one function the worker, and any later main-thread caller, runs.

**Contract**: `sampleExactLuma(width, height, readStrip: (y: number, rows: number) => ArrayLike<number>, stripRows = 512): LumaStats`. For any strip height it equals `computeLumaStats(lanczosResize(full, …, autoSampleSize(…)))`.

#### 4. Tests

**Files**:

- `tests/lanczos.test.ts`, `tests/exact-sample.test.ts`: streaming parity with `lanczosResize`. Covered: the Pillow fixtures from `tests/fixtures/lanczos/cases.json`, generated shapes of each pass combination, strip heights 1, 7 and 512, a tall over-100:1 image, a 1 × 1 image, an image ≤ 512 px, and the argument checks.

### Success Criteria:

#### Automated Verification:

- The streaming and sampler tests pass: `npx vitest run tests/lanczos.test.ts tests/exact-sample.test.ts` — not run: needs Phase 1 output
- The unit suite passes: `npm run test:unit` — at planning: exit 0
- Type checking passes: `npm run typecheck` — at planning: exit 0
- Linting has no errors: `npm run lint` — at planning: exit 0 (104 pre-existing warnings)

---

## Phase 2: The worker and its client

### Overview

A thin worker that decodes and samples a `File` off the main thread, and a client that owns the request lifecycle and the fallback.

### Changes Required:

#### 1. Worker entry

**File**: `src/lib/engines/auto-sample.worker.ts`

**Intent**: Decode the photo with `createImageBitmap(file, { imageOrientation: "from-image" })` and feed `sampleExactLuma` from `OffscreenCanvas` strips. The strip canvas is sRGB, `willReadFrequently`, filled white, with smoothing off, as `readImageRgba` reads. Post the stats and the bitmap's size, or a scrub-safe failure (the error's class name only).

**Contract**:

- Request: `{ id: number; file: Blob }`.
- Reply: `{ id; ok: true; stats: LumaStats; width; height }` or `{ id; ok: false; error: string }`.
- The bitmap is closed after use. No DOM APIs beyond `createImageBitmap` and `OffscreenCanvas`.

#### 2. Client and analysis orchestration

**File**: `src/lib/engines/auto-sample.client.ts`

**Intent**: One place that starts a sample, matches replies by id, cancels, times out at 20 s, and falls back to the canvas sample with a report. The worker factory, timers, fallback and reporter are injected, so unit tests need no browser.

**Contract**:

- `analyzePhoto(file, deps): { result: Promise<{ stats: LumaStats; source: "exact" | "canvas" }>; cancel(): void }`.
- On unsupported, a worker error, a failure reply or the timeout, it resolves with `deps.fallback()`, then calls `deps.report(reason, error, outcome)`: `error` is the worker's error class name or `null`, and `outcome` is `"canvas"`, or `"none"` when the fallback threw. The reasons are `"unsupported"`, `"error"` and `"timeout"`. The photo's integer size comes from the caller (`useAutoSample` passes the decode's size to `describeAutoSampleFallback`), not from `analyzePhoto` (owner decision 2026-12-26, ai-review P2 on #427).
- If the fallback also throws, the promise rejects.
- `cancel()` terminates the in-flight worker and settles nothing further.
- The production default for `deps` constructs `new Worker(new URL("./auto-sample.worker.ts", import.meta.url), { type: "module" })` lazily.

#### 3. Tests

**File**: `tests/auto-sample-client.test.ts`

**Intent**: With a fake worker and fake timers, check:

- an exact reply resolves with `source: "exact"`;
- a reply for another id is ignored;
- a failure reply, a worker `error` event, a missing `Worker`/`OffscreenCanvas`/`createImageBitmap` and the 20 s timeout each fall back and report once, with that reason;
- `cancel()` terminates and settles nothing;
- a throwing fallback rejects.

### Success Criteria:

#### Automated Verification:

- The client tests pass: `npx vitest run tests/auto-sample-client.test.ts` — not run: needs Phase 2 output
- The unit suite passes: `npm run test:unit` — at planning: exit 0
- Type checking passes: `npm run typecheck` — at planning: exit 0
- Linting has no errors: `npm run lint` — at planning: exit 0 (104 pre-existing warnings)

---

## Phase 3: One Auto analysis in the workspace

### Overview

The workspace runs one exact analysis per photo through a hook, holds Enhance while it runs with Auto on, and drops MAXIM's separate analysis.

### Changes Required:

#### 1. Hook

**File**: `src/components/hooks/useAutoSample.ts`

**Intent**: Given the current source `File` and object URL, run `analyzePhoto` once per URL, cancel it on change or unmount, and report through Sentry. The report names the reason, the integer size and the consequence, e.g. "Auto used the canvas estimate, which can differ by browser".

**Contract**: `useAutoSample(file, url): { status: "idle" | "analyzing" | "ready"; stats: LumaStats | null; source: "exact" | "canvas" | null; url: string | null }`. A result for a URL that is no longer current is dropped.

#### 2. Workspace

**File**: `src/components/enhance/EnhanceWorkspace.tsx`

**Intent**:

- Replace the analysis effect's sampling and the whole MAXIM exact-sample effect with `useAutoSample`. The decode for `sourceDims` stays.
- Apply Auto for Local, Bread and MAXIM from the one sample when it lands, if Auto is still on.
- Disable Local's Enhance, and Process with Cloud AI on Bread and MAXIM, while `waitsForAutoSample(…)` holds. Show "Analyzing photo…" with the spinner.
- Remove `maximSampleRef` and its resets.

**Contract**: `applyAuto` and the analysis effect read the hook's `stats`. `submitCloud` and the Local Enhance handler return early while waiting, in case a click races the render. Sunburst is unchanged.

#### 3. Helpers and copy

**Files**:

- `src/components/enhance/param-panel-helpers.ts`, `tests/param-panel-helpers.test.ts`: remove `needsMaximSample`, `MaximSample` and `maximAutoStats` with their tests. Add `waitsForAutoSample({ autoOn, status, engine, isSunburst }): boolean`, with tests covering each row of the "Enhance waits for Auto" definition.
- `src/lib/enhance-strings.ts`: add `workspace.analyzing: "Analyzing photo…"`.
- `src/lib/engines/auto-params.client.ts`: rewrite the header and the `sampleImageLuma` and `sampleMaximLuma` comments. `sampleImageLuma` becomes the fallback. `sampleMaximLuma` is kept only for the `maxim-cloud-path` parity spike. Drop "Local keeps `sampleImageLuma`".

Before editing, grep for the old claims: `Local keeps`, `canvas sample`, `exact sample runs only`, `needsMaximSample`, `maximAutoStats`. Every hit outside `context/archive/` and `context/changes/maxim-cloud-path/` belongs in this phase.

### Success Criteria:

#### Automated Verification:

- The helper tests pass: `npx vitest run tests/param-panel-helpers.test.ts` — at planning: exit 0 (they will change in this phase)
- The unit suite passes: `npm run test:unit` — at planning: exit 0
- Type checking passes: `npm run typecheck` — at planning: exit 0
- Linting has no errors: `npm run lint` — at planning: exit 0 (104 pre-existing warnings)
- No stale claim is left: `! git grep -n -e "needsMaximSample" -e "maximAutoStats" -e "maximSampleRef" -- src tests` — at planning: exit 1 — expected until Phase 3 (22 matching lines today)
- The build emits the worker: `npm run build` then `ls dist/client/_astro/ | grep -i "auto-sample"` — not run: writes
- The existing MAXIM and north-star browser specs still pass: `npx playwright test tests/e2e/maxim-denoise-path.spec.ts tests/e2e/north-star-cloud-result.spec.ts` — not run: needs the local stack and the served function (`context/foundation/test-plan.md` §6.3)

#### Manual Verification:

- The owner selects a large photo with Local in the local app, served by `npm run build && npx wrangler dev`. "Analyzing photo…" shows briefly, then Auto values appear and Enhance works, and the page stays responsive meanwhile.
- After the deploy, the owner selects a photo on a phone with Local. The wait before Enhance is acceptable.

**Implementation Note**: The manual checks are the owner's acceptance. A pending one does not block Phase 4.

---

## Phase 4: The browser shows the exact sample's Auto

### Overview

E2E phase, driven by `/rune-e2e`. The risk it protects: in the built app, Local's Auto in a real browser must come from the worker's exact sample, not the canvas. A regression back to canvas would pass every unit test. Phase 3 builds the feature.

### Changes Required:

- `tests/e2e/fixtures/`: a new synthetic, lossless fixture (PNG with no ICC profile, so the decode is the same everywhere), generated by a committed command recorded in `tests/e2e/fixtures/README.md` like the existing synthetic ones. Requirement: in Playwright's Chromium, the canvas sample and the exact sample give Local Auto gammas at least 0.01 apart. Its README entry records both values.
- `tests/e2e/local-auto-exact-sample.spec.ts`: anonymous, Local engine. Upload the fixture and wait for Auto. Assert that the Brightness (gamma) slider's value equals the exact-sample gamma computed in Node from the same file: decode, `lanczosResize` to `autoSampleSize`, `computeLumaStats`, `recommendParams(…, "local")`. No `waitForTimeout`.

### Success Criteria:

#### Automated Verification:

- The spec passes: `npx playwright test tests/e2e/local-auto-exact-sample.spec.ts` — not run: needs Phase 3 output
- The staged deliberate break turns it red: the hook switched to the canvas sample (`/rune-e2e` records the run) — not run: needs Phase 3 output

**Implementation Note**: `/rune-e2e` drives this phase: one reviewed test, proven by a single-spec run and a staged deliberate break. `/rune-implement` hands it off.

---

## Testing Strategy

### Unit Tests:

- Streaming Lanczos against `lanczosResize` and the Pillow fixtures, with every pass combination, strip heights, the tall branch and the minimal sizes.
- `sampleExactLuma` against the whole-image composition.
- `analyzePhoto`: success, stale id, failure reply, error event, unsupported APIs, timeout, cancel, and a throwing fallback.
- `waitsForAutoSample`: each row of the definition.

### Integration Tests:

- None. No server, database or Edge Function changes.

### E2E Tests:

- Phase 4: the slider shows the exact sample's gamma in the built app.

### Manual Testing Steps:

1. Run the app with `npm run build && npx wrangler dev`, choose Local and select `test-photos/licensed/06-phone-rain-galaxys24ultra.jpg` (24 MP, EXIF orientation 6). "Analyzing photo…" shows and then clears, and the page stays scrollable.
2. Turn Auto off before the analysis lands. Enhance frees at once, and the sliders keep their values when the sample lands.
3. Choose another photo mid-analysis. The sliders show the second photo's Auto.

## Performance Considerations

- **Main thread:** no added work beyond today's decode.
- **Time to Auto,** measured on this laptop in Chromium: 0.3–0.8 s of worker compute plus a worker read of 0.15–0.4 s. Firefox: 0.8–3.1 s. A phone will be slower, and Enhance waits that long with Auto on.
- **Worker memory:** one strip (≤ 512 rows × width × 4 bytes, 16 MB at 8000 px) plus a 512-px-wide intermediate (12 MB at 6000 rows), besides the browser's own decoded bitmap.

## Migration Notes

- No data or schema changes.
- Local's Auto values change on photos where the canvas and exact samples differ. In Chromium on the tuning originals that is ≤ 0.03 γ, and S17-04 sits at the guard in both. Users re-tune with the sliders as before.

## References

- Research: `context/changes/local-auto-deterministic-sample/research.md`
- Measurements: `context/changes/local-auto-deterministic-sample/evaluations/sampler-cost*.md`
- Predecessor: `context/changes/maxim-cloud-path/frame.md` § Browser parity; `context/changes/maxim-cloud-path/reviews/impl-review-phase-4-419d400.md`
- Similar pattern (pure core and a thin hook): `src/components/hooks/useCloudGamma.ts`

## Progress

> Convention: `- [ ]` pending, `- [x]` done, `- [-]` not applicable (` — n/a: <reason>` required). Append ` — <commit sha>` when a step lands. A Manual row takes ` — accepted at <full sha>` when a human confirms it. Do not rename step titles. See `references/progress-format.md`.

### Phase 1: Strip-fed exact sample core

#### Automated

- [x] 1.1 The streaming and sampler tests pass — 95a8f49
- [x] 1.2 The unit suite passes — 95a8f49
- [x] 1.3 Type checking passes — 95a8f49
- [x] 1.4 Linting has no errors — 95a8f49

### Phase 2: The worker and its client

#### Automated

- [x] 2.1 The client tests pass — 8e4e898
- [x] 2.2 The unit suite passes — 8e4e898
- [x] 2.3 Type checking passes — 8e4e898
- [x] 2.4 Linting has no errors — 8e4e898

### Phase 3: One Auto analysis in the workspace

#### Automated

- [x] 3.1 The helper tests pass — 4354392
- [x] 3.2 The unit suite passes — 4354392
- [x] 3.3 Type checking passes — 4354392
- [x] 3.4 Linting has no errors — 4354392
- [x] 3.5 No stale claim is left — 4354392
- [x] 3.6 The build emits the worker — 4354392
- [x] 3.7 The existing MAXIM and north-star browser specs still pass — 4354392

#### Manual

- [x] 3.8 The owner selects a large photo with Local in the local app — accepted at 8917aeb4cc8a68bd574f3acf7c98ab1ead03e7ff
- [x] 3.9 After the deploy, the owner selects a photo on a phone with Local — accepted at 8917aeb4cc8a68bd574f3acf7c98ab1ead03e7ff

### Phase 4: The browser shows the exact sample's Auto

#### Automated

- [x] 4.1 The spec passes — be2bdfa
- [x] 4.2 The staged deliberate break turns it red — be2bdfa
