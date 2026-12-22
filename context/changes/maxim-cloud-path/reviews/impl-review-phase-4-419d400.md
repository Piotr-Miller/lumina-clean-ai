<!-- IMPL-REVIEW-REPORT -->

# Implementation Review: MAXIM as the Replicate Cloud AI path

- **Plan**: `context/changes/maxim-cloud-path/plan.md`
- **Scope**: Phase 4 (phases 1–9)
- **Session**: fresh
- **Base**: `c6ea164a9ef27fd19da8c9898858d76f83e48b15` (Phase 3 commit)
- **Head**: `419d400face26efcaa979b9fedc6549a79c5aa9d`
- **Worktree**: excluded
- **Checks ran at**: `419d400face26efcaa979b9fedc6549a79c5aa9d`
- **Manual acceptance**: 0 of 2 confirmed — pending: 4.5, 4.6
- **Date**: 2026-12-22
- **Verdict**: APPROVED
- **Findings**: 0 critical, 1 warning, 1 observation

## Verdicts

| Dimension           | Verdict |
| ------------------- | ------- |
| Plan Adherence      | PASS    |
| Scope Discipline    | PASS    |
| Safety & Quality    | WARNING |
| Architecture        | PASS    |
| Pattern Consistency | PASS    |
| Success Criteria    | PASS    |

## Findings

### F1 — MAXIM's Auto sample blocks the main thread on every photo load, Local users included

- **Severity**: ⚠️ WARNING
- **Impact**: 🔎 MEDIUM — real tradeoff; pause to reason through it
- **Dimension**: Safety & Quality
- **Location**: src/components/enhance/EnhanceWorkspace.tsx:195-211
- **Detail**: Whenever the active path's provider is `replicate-maxim`, the analyze effect runs `sampleMaximLuma(img)` synchronously inside the decode's `.then` callback (`:198`), whatever the engine. `sampleMaximLuma` reads the full-size decode in strips and runs the Lanczos port (`src/lib/engines/auto-params.client.ts:61-65`). Check 4.7 measured that sample at 842–1485 ms per tuning photo on this desktop, headless with CPU raster (`evaluations/parity-app.md`, "Sample ms"). The plan expects a phone to be slower.
  - It runs for visitors who never pick Cloud: Local users and signed-out users, who cannot submit to Cloud at all.
  - It sits between `setStats(s)` (`:191`) and `setLocalParams(...)` (`:205`), and React batches both updates in one render. Local's first Auto render is therefore held back by the full sample. That conflicts with the plan's "Local keeps `sampleImageLuma`" intent (What We're NOT Doing) for the photo's first render.
  - The upload repeats the same full-size read (`src/lib/engines/canvas-helpers.ts:171`), which is planned and runs only on submit.
  - Nothing reaches users today because `maxim` is seeded disabled. It will once the path is activated (Phase 9).
- **Fix A ⭐ Recommended**: Run the MAXIM sample only once the Cloud engine is selected on the maxim mode, for example in an effect keyed on `engine === "cloud" && isMaxim` and the source URL, and leave Local's analysis path untouched.
  - Strength: Local and signed-out visitors pay nothing. Local's first render is no longer delayed. Auto semantics are unchanged.
  - Tradeoff: Switching to Cloud costs about a second (more on a phone) before the Auto value is ready. The panel needs a short pending state, or the default gamma until the value is ready.
  - Confidence: MED — the effect structure suits this, but the Auto and override bookkeeping must still reset correctly when the photo changes.
  - Blind spot: No phone timing has been measured. 4.7's numbers are from desktop headless Chromium.
- **Fix B**: Keep the eager sample, but defer it after Local's state commits (`setTimeout(0)` or `requestIdleCallback`) and guard it with `cancelled`.
  - Strength: Smallest change. Local's first render is no longer blocked by it.
  - Tradeoff: Every visitor still pays the 1–1.5 s main-thread block, just later. It can freeze a slider drag right after upload.
  - Confidence: HIGH — a scheduling-only change.
  - Blind spot: How a phone behaves under memory pressure with the full-size RGBA buffer (≈ 4 bytes × source pixels) on every load.
- **Decision**: FIXED — owner decision 2026-12-22, Fix A: the exact sample runs in its own effect only when `needsMaximSample(cloudMode, engine)` (MAXIM mode and the Cloud engine), once per photo; until it lands, MAXIM's Auto uses the canvas sample. Unit tests in `tests/param-panel-helpers.test.ts`; in the browser, on a 3840×2560 tuning photo with `maxim` active locally, Local showed no long task ≥ 300 ms and switching to Cloud showed one of 488 ms, with Auto gamma moving to 1.5386 (S17-01's rated value).

### F2 — A failed MAXIM sample is silent and leaves Auto showing a gamma not computed for this photo

- **Severity**: 💡 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Safety & Quality
- **Location**: src/components/enhance/EnhanceWorkspace.tsx:197-210, :395-402
- **Detail**: When `sampleMaximLuma` throws (for example, the full-size RGBA allocation fails on a phone), the `catch` sets `ms = null`, which is fine for Local, but there is no Sentry warning and no note. With Auto on, `setMaximOverridden(new Set())` still runs (`:210`), while `maximParams` keeps whatever it held: the default 1.5, or the previous photo's Auto value. The panel then shows Auto on, with no "adjusted" marker, for a gamma that was not computed for this photo. `applyAuto` (Restore Auto or Recalculate) has the same gap: it clears the MAXIM override set (`:402`) but leaves the value alone when `maximStats` is null (`:399`). The plan applies the lesson "no silent degradation" (`lessons.md:187-192`), and its Definitions say a new photo resets to Auto. Today a submit after such a failure would most likely fail too, at the same full-size read in `drawMaximPng`, with `prepareFailed` and no job. That is why this is an observation. Phase 5's live re-tune will make a wrong Auto value visible in the result.
- **Fix**: On a sampler failure, fall back to `recommendMaximGamma(s)` from the canvas `sampleImageLuma` stats, which the plan says differ by at most one p50 level, and send a Sentry warning that names the consequence. Apply the same fallback in `applyAuto`.
- **Decision**: FIXED — owner decision 2026-12-22: `maximAutoStats` gives the exact sample only when it succeeded for this photo, otherwise the canvas sample, in both the analysis and `applyAuto`; a failed sample sends a Sentry warning (`maxim auto sample failed: canvas estimate kept`, integer dims and the error's class name).

## Review Notes

- **Bookkeeping in diff**: `context/changes/maxim-cloud-path/plan.md`, `context/changes/maxim-cloud-path/reviews/impl-review-phase-3-c6ea164.md`. The Lead's local SHA write-back for rows 4.1–4.4 and 4.7 is excluded from the review boundary, as the Lead asked.
- The implementation-review filter selected 37 of 41 lessons. The ones that bear on this phase: the watchdog backstop and catch-up, timeouts sized to the cold-boot ceiling, and no silent degradation (F2).
- **Plan drift**: every planned file is present and matches its contract. `cloudPathMode` uses `Object.hasOwn`, so prototype keys (`toString`, `__proto__`) map to `unavailable`, and the tests pin this. `convertResubmitPathId` allows only the Bread mode. `submitCloud` also returns early when `cloudUnavailable`. MAXIM sends `{ pathId, prepare: prepareMaximUpload }` with no params, and the test pins the POST body as `{fileExtension: "png", mimeType: "image/png", pathId: "maxim"}`. `PARAM_RANGES.maxim.gamma` is the same object as Local's. `landingCopyFor` overrides only the two planned answers, and "Is my photo uploaded anywhere?" keeps the base text. Two changes outside the plan are benign: `ParameterPanel.tsx` takes the new `PanelParams` type, and `tests/cloud-job-decisions.test.ts` covers the widened `isCloudUnavailable`.
- **Lanczos port**: read line by line against Pillow 12.3's `precompute_coeffs`, `normalize_coeffs_8bpc`, the 8bpc horizontal and vertical passes, `ImagingResampleInner`'s `ybox_first`/`ybox_last` trimming and `ImagingCopy`. The tall-image branch matches Pillow 12.3.0's own `Image.resize` source, inspected locally. No mismatch found. The int32 headroom holds: the largest sum is about 255 × 1.2 × 2²², well under 2³¹ before the `>>` shift.
- **Fixtures**: `tests/fixtures/lanczos/generate.py` was run with Pillow 12.3.0 on a copy whose output path was redirected to the scratchpad. Its output is byte-identical to the committed `cases.json`, which was not rewritten.
- **4.1** — `npx vitest run` over the eight targeted files exited 0: 8 files, 154 tests.
- **4.2** — `npm run test:unit` exited 0: 41 files, 772 tests.
- **4.3** — `npm run typecheck && npm run lint` exited 0, with 0 errors and 104 warnings. None of the warnings is in a file this commit changed.
- **4.4** — `npm run format:check` exited 0.
- **4.7** — not re-run, as the Lead asked. The artifact was checked instead: `evaluations/parity-app.json` records the resampler, gamma and `check_4_7` verdicts as PASS. Every source hash in its `provenance` matches the file at `419d400`: `auto-params(.client).ts`, `image-helpers.ts`, `canvas-helpers.ts`, `lanczos.ts`, `redraw-bound.ts`, the parity script and `maxim-denoise.py`. So the measurement ran on the committed code. All eight photos are bit-identical to the rated inputs. Three photos reach |ΔLUT| 2 (S17-02, -03 and -05), within the revised ≤ 2 rule, and the guard decision matches on all eight.
- **Disclosed size deviation, not a finding**: for S17-21 (6016×4000) the rated input is 1528×1016, while `maximUploadSize` gives 1536×1022. That size is correct under the Definitions' round-up rule. The parity runs compare at the rated size, and both `parity.md` (confirmed at 1.3) and `parity-app.md` disclose the difference. `parity.md` says 1536×1021, and the code's `ceil` gives 1022, so `parity-app.md`'s figure is the right one.
- **Not verified**: the strip read's orientation handling. Nothing in 4.7's corpus carries an EXIF orientation tag 2–8. `readImageRgba` draws source rectangles of an oriented `HTMLImageElement`, so whether a tag-6 JPEG comes out upright depends on the browser using oriented coordinates for the source rectangle. The planned Phase 6 spec checks PNG, size and metadata, not orientation. Consider a tag-6 fixture there.
- **Watchdog**: no server-side stall threshold competes with the 600 s budget. The reapers act on storage objects by age, not on `processing` rows. `SOURCE_URL_TTL_SECONDS = 3600` (`supabase/functions/enhance/index.ts:103`) covers the 460 s cold call.
- **Mutation** — The watchdog budget and the mode table map to R6 (a healthy cold-boot job is false-failed) and to the upload gate. I ran `npx stryker run --mutate "src/lib/cloud-path-mode.ts"`, and it exited 0. The config also mutated its other scoped files. For `cloud-path-mode.ts`: 26 killed, 1 survived. The survivor, `path === null ||` → `false ||` at `:43`, is equivalent, because `cloudPathMode(null)` is `unavailable` and is still refused. The other files' survivors are outside this change.
