# MAXIM as the Replicate Cloud AI path — Implementation Plan

## Overview

Add MAXIM ("Image Denoising", `google-research/maxim` on Replicate) as a third Cloud AI path, `maxim`, which the owner can choose in `/admin/cloud`. It takes over Bread's role as the Replicate path, and GPT-Image-2.6 Sunburst stays. The path delivers the recipe the owner rated blind on 2026-12-22:

1. the browser redraws the photo to an EXIF-free PNG whose long edge is at most 1536 px;
2. one MAXIM call denoises it on Replicate;
3. the browser applies Local Auto's gamma LUT to the result, which the user can re-tune for free.

The work ships dark: the path is seeded disabled. Activation, and the `/privacy` wording that names Replicate, wait for a Replicate data processing agreement (owner decision 2026-12-22).

## Current State Analysis

The frame's reframed problem, updated by the verification on 2026-12-22 (`context/changes/maxim-cloud-path/frame.md`, "Verification result (2026-12-22)"):

> The path must deliver Local Auto's exposure faithfully, because that is what carried the win over Bread, together with a MAXIM denoise. The only form that fits the existing seam is downscale first, then one call.

The blind set `maxim-recipe-verify-1` (`context/changes/maxim-cloud-path/evaluations/verify.md`) settled three things:

- **Part 1, HOLDS.** The one-call recipe was preferred or tied against the rated `maxim-gamma` on 8 of 8, and slightly preferred on 5. No fidelity loss.
- **Part 2, EXPOSURE ALONE PASSES.** Gamma alone beat both Bread arms 8 of 8. The gamma is load-bearing.
- **Part 3, NO CONSISTENT PREFERENCE.** At Bread's size the denoise was preferred on 1 of 8 and tied on 7. The owner chose to stay with MAXIM ("zostaje przy maxim", 2026-12-22).

Hypotheses carried from the frame:

- **D1-alt** is confirmed: exposure carried gate 2.
- **D1-initial** is NONE.
- **D2**: the recipes differ, but the deliverable one does not lose.
- **D3**: tiling cannot live in the Edge Function. It is moot for the one-call recipe.

What exists now (grounded in `research.md` and re-read for this plan):

- **Database.** `cloud_paths.provider` is checked `in ('replicate','openai')` (`supabase/migrations/20261205120000_sunburst_path_and_pilot_bypass.sql:59-61`). The admin panel, `admit_cloud_job` and `read_cloud_usage` are generic over rows, so a new row needs only a migration (`research.md` § 2–3). A path can only be added by migration, because `service_role` has SELECT and UPDATE only.
- **Edge.** `replicateProvider` has Bread wired in: `version: BREAD_VERSION`, `input: buildBreadInput(...)` (`supabase/functions/enhance/providers.ts:192-267`). Its `prepare`, create-with-429-retry, error handling and `cancel` are not Bread-specific. `/callback` is generic. It cross-checks one prediction id, fetches only from `replicate.delivery`, and accepts a string or array `output` (`supabase/functions/enhance/index.ts:349-527`; `src/lib/services/replicate-webhook.ts:167-175`).
- **MAXIM's predictor.** It reads `Image.open(...).convert("RGB")`, so alpha is harmless. It makes the shape even, pads symmetrically to multiples of 64, unpads, and saves `output.png` (`maxim/predict.py:113-146` on GitHub main, read 2026-12-22; the 2022 Cog image was not compared byte for byte, `research.md:340`). Spike timings show the cost of a first call at a new **padded** shape: 69–79 s of processing, against 29–32 s for a repeat (`frame.md`, "Verification progress").
- **Client.** It knows two modes, keyed by provider: generative (`openai`) or "everything else gets Bread" (`src/lib/cloud-path-mode.ts:11-26`; rule F4). On a non-generative path:
  - Bread params are sent (`src/components/enhance/EnhanceWorkspace.tsx:278-285`);
  - the original bytes are uploaded, EXIF included, unless the orientation tag forces a redraw (`src/lib/services/cloud-upload.client.ts:92-103`);
  - the panel shows Bread's gamma 1.0–1.5 and strength sliders (`src/lib/engines/auto-params.ts:19-28`).
- **Chroma post-pass.** It is gated on `activeCloudPath?.id === "bread"` (`src/pages/index.astro:60-63`), so `maxim` gets none. That matches the rated arm.
- **Watchdog.** `PROCESSING_WATCHDOG_MS = 300_000` applies to every path (`src/components/hooks/useCloudJob.ts:100-101`). Spike B's cold call took 460 s end to end (`research.md:370-386`).
- **Privacy.** `/privacy` says Replicate "is switched off … will not be switched back on before this notice is updated to cover it" (`src/pages/privacy.astro:110-113`). `tests/privacy-page.test.ts:27-31` pins that wording as the owner's 2026-12-06 decision ("no DPA, so no transfer"). Replicate's self-serve terms have no DPA (`research.md:274-293`). The owner's inquiry to legal@replicate.com is unanswered.
- **Code-origin constraint the plan relies on.** The create-job schema caps `gamma` at 1.5 for every path (`src/lib/services/photo-job.schema.ts:37-38`). Gamma is applied client-side, so the server never sees MAXIM's gamma, and this cap does not constrain the path.

### Carried from predecessor

none — no Predecessor line

## Definitions

| Term                                | Decided meaning                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | Origin                                                                                                                                                   | On degenerate data (tie, duplicate, empty, boundary, legacy)                                                                                                                                                                                                                                                                   | Verified by                                                                                                                                     |
| ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| MAXIM upload size ("Bread's size")  | The long edge becomes `min(1536, source long edge)`. The aspect ratio is kept, and the short side is rounded so it never exceeds the source's aspect. The photo is never upscaled.                                                                                                                                                                                                                                                                                                              | user (one-call recipe rated at Bread's size, `evaluations/verify.md`; owner 2026-12-22)                                                                  | 4032×3024 → 1536×1152. 3024×4032 → 1152×1536. Exactly 1536×1024 → unchanged. 1200×800 → unchanged. 6000×1000 → 1536×256. 1×1 → 1×1.                                                                                                                                                                                            | Phase 4 unit tests of `maximUploadSize`                                                                                                         |
| MAXIM upload format                 | Every photo is decoded at full size, upright (EXIF orientation applied), read 1:1 from a canvas in strips with no canvas scaling, and downscaled to `maximUploadSize` by a JS port of Pillow's `Image.resize(size, Image.LANCZOS)` that is bit-exact on 8-bit RGB. The result sits on opaque white and is encoded as PNG. No EXIF, GPS or other metadata leaves the browser (owner decision 2026-12-22: canvas `drawImage` scaling missed the rated inputs on 8 of 8, `evaluations/parity.md`). | product (EXIF-free redraw before a third-party model, rule F4 in `cloud-path-mode.ts`; PNG is the rated input format) + user (owner decision 2026-12-22) | An alpha PNG is flattened onto white. A tag-6 JPEG is rotated. A JPEG with GPS loses it. A source over 16.7 MP is still read in strips, never through one oversized canvas. A redraw failure creates no job.                                                                                                                   | Phase 4 `tests/lanczos.test.ts` against Pillow fixtures; Phase 4 re-measure (4.7); Phase 6 E2E (PUT body is PNG, no metadata, long edge ≤ 1536) |
| Auto gamma (MAXIM)                  | `recommendParams(stats, "local").gamma`, where `stats` is `computeLumaStats` of a ≤ 512 px downscale made by the same Pillow-exact Lanczos from the full-size decode, not canvas `sampleImageLuma`. Range 1.0–1.8, step 0.05. Local keeps `sampleImageLuma`, so on one photo the two Autos can differ by a p50 level (owner decision 2026-12-22).                                                                                                                                               | product (the rated recipe, gate 2 and `verify-1`) + user (owner decision 2026-12-22)                                                                     | `clipRatio > 0.005` → at most 1.1. Very dark `p50` → clamped to 1.8. A manual override holds until Restore Auto. A new photo or Start over resets to Auto. Measured with Pillow's Lanczos on the 8 tuning photos (2026-12-22): rated γ exactly on 5, ΔLUT 2 on S17-02, -03 and -05; S17-04 stays at 1.1 (`clipRatio` 0.00726). | Phase 4 re-measure (4.7) under the revised gamma rule; Phase 4 test: `PARAM_RANGES.maxim.gamma` equals `PARAM_RANGES.local.gamma`               |
| MAXIM result (shown and downloaded) | The MAXIM output with the current gamma LUT applied per RGB channel, encoded as JPEG at q0.92. The slider and Download always show the same bytes.                                                                                                                                                                                                                                                                                                                                              | user (live re-tune, owner 2026-12-22)                                                                                                                    | γ = 1.0 still re-encodes, so Download is always `.jpg`. If gamma cannot be applied, the raw MAXIM PNG is shown and downloaded, with a one-line note and a Sentry warning.                                                                                                                                                      | Phase 5 unit tests of the gamma orchestrator; Phase 6 E2E                                                                                       |
| Live re-tune                        | After a result, a gamma change re-applies the LUT to the cached raw output after the 350 ms debounce Local uses. It never issues a network request.                                                                                                                                                                                                                                                                                                                                             | user (owner 2026-12-22)                                                                                                                                  | A change during an in-flight re-apply: the latest value wins and the stale render is discarded. Start over mid-render: discarded. A slider moved before the result: the first render uses the current value.                                                                                                                   | Phase 5 unit test of latest-wins; Phase 6 E2E (no second create-job)                                                                            |
| MAXIM processing watchdog           | 600 s from the first `processing` event, for provider `replicate-maxim` only. Every other provider keeps 300 s.                                                                                                                                                                                                                                                                                                                                                                                 | user (stated assumption, not overturned, 2026-12-22; measured cold 460 s)                                                                                | A cold start over 600 s shows the timeout copy and Try again, and the job counts.                                                                                                                                                                                                                                              | Phase 4 `tests/cloud-timings.test.ts`                                                                                                           |
| MAXIM cost estimate                 | `est_cost_usd = 0.0200` per job: the measured 69–79 s first-shape processing × $0.000225/s ≈ $0.018, rounded up. It is snapshotted at admission, like every path.                                                                                                                                                                                                                                                                                                                               | product ("highest bound" method of `20261205120000`, line 12) + user (stated assumption, not overturned)                                                 | A client that bypasses the redraw can cost more per job: an out-of-memory call is billed about 27.5 s (≈ $0.006), and a fitting 2–3 MP input perhaps $0.03. The path's job caps bound that.                                                                                                                                    | Phase 2 integration test of the seed row                                                                                                        |
| "MAXIM replaces Bread"              | The `bread` path stays disabled with its code dormant: provider, chroma post-pass, Convert-to-RGB and E2E all stay. Removal is a later change.                                                                                                                                                                                                                                                                                                                                                  | user (owner 2026-12-22)                                                                                                                                  | A fresh `db reset` still seeds Bread active. The panel can still re-enable Bread.                                                                                                                                                                                                                                              | Phase 3 Bread body regression test; existing E2E unchanged                                                                                      |

## Desired End State

- `/admin/cloud` lists a `maxim` path, "MAXIM denoise (Replicate)", with provider `replicate-maxim`. It is disabled and inactive, estimated at $0.0200, with caps of 3 a day and 30 a month.
- When the owner activates it, the enhance page's Cloud engine:
  - shows one "Brightness (gamma)" slider in Local's range with Auto;
  - uploads an EXIF-free PNG of at most 1536 px;
  - waits up to 10 minutes with an honest cold-start line;
  - shows the MAXIM result brightened in the browser, and re-brightens it live as the slider moves.
- The Edge Function's `/start` creates one MAXIM prediction pinned to version `494ca4d5…af9f9` with `{model: "Image Denoising", image: <signed URL>}`. `/callback` stores the PNG as for Bread, and `/cancel` stops it.
- Production carries the migration and the code, and a maintainer smoke under the DB pause has proven the hosted path (Phase 8).
- After Replicate signs a DPA with SCCs, `/privacy` names Replicate as a processor, and the owner may switch the active path (Phase 9).

Verify with the Progress section: Phases 1–7 green in CI and locally, Phase 8's `evaluations/rollout.md`, and Phase 9's privacy test.

### Key Discoveries:

- The provider seam needs only a factory over Bread's existing Replicate code. Bread's `prepare`, `cancel` and error paths have no Bread logic (`supabase/functions/enhance/providers.ts:192-267`).
- The client post-processing seam returns one blob for both slider and Download (`src/lib/services/cloud-result-postprocess.client.ts:101-128`; `src/components/hooks/useCloudJob.ts:340-388`). MAXIM's gamma sits after it, in the workspace, so it can re-run without re-fetching.
- `fitWithinPixels` already rounds the short side up so the aspect never grows (`src/lib/engines/redraw-bound.ts:41-53`). The long-edge rule follows the same discipline.
- Sunburst's EXIF-free redraw is the precedent for a metadata-free upload. It uses `getContext("2d", { colorSpace: "srgb" })`, a white fill and `imageSmoothingQuality = "high"` (`src/lib/engines/canvas-helpers.ts:94-117`).
- The rated inputs and originals are on disk for a free parity measure:
  - originals: `test-photos/private/s19/inputs/<pid>-common.jpg`, which S-20 decoded with sharp 0.34.5;
  - the spike's Lanczos inputs: `test-photos/private/maxim-cloud-path-spike/inputs/<pid>-<w>x<h>.png`;
  - the per-photo LUT: `scripts/spikes/maxim-denoise.py:293-312`.
- Lessons applied:
  - watchdog backstop and catch-up (`context/foundation/lessons.md:61-87`);
  - timeouts sized to the cold-boot ceiling (`:89-94`);
  - the real signing secret and `EDGE_FUNCTION_URL` at flip-ON (`:117-129`);
  - no silent degradation (`:187-192`);
  - ablate from the rated artifact (`:166-171`);
  - measure the premise in the first phase (`:259-264`);
  - enumerate stale pointers (`:245-250`);
  - never bind evidence to branch SHAs (`:280-285`).

## What We're NOT Doing

- **Full-frame tiling**, or any orchestrator outside the Edge Function. The one-call recipe is rated (`verify.md`, part 1).
- **Output above 1536 px**, or upscaling small photos.
- **Removing Bread** (owner 2026-12-22). Its code, chroma post-pass, Convert-to-RGB and E2E stay.
- **A server-side pixel check on the MAXIM source.** The browser bounds the input. A bypassing client can cost at most a few cents a job, and the path's job caps bound the total (Definitions, cost estimate).
- **Keep-warm or pre-warm calls.** Keeping a T4 warm costs about $19 a day.
- **JPEG input to MAXIM.** It was never tested, and the rated input was PNG.
- **A gamma parameter on the server**, or widening the create-job gamma cap.
- **The chroma post-pass on MAXIM.** It stays Bread-only.
- **Changing Local's Auto sampler.** Local keeps canvas `sampleImageLuma`, whose result varies by browser on knife-edge photos such as S17-04 (`frame.md` § Browser parity). Making Local deterministic would change Local in production, so it is a separate change (owner decision 2026-12-22).
- **Any change to Sunburst, `admit_cloud_job`, `read_cloud_usage` or the admin panel's code.**
- **Activating `maxim` for users before Replicate signs a DPA with SCCs** (owner decision 2026-12-06, reaffirmed 2026-12-22).
- **Rewording the sign-in prompt's "Cloud AI delivers a noticeably cleaner result than the local engine"** (`src/lib/enhance-strings.ts`, `signInPrompt.body`). The claim pre-exists on every path. For MAXIM, `verify.md` part 3 tied gamma alone on 7 of 8, and real Local was never rated. This is flagged for the owner, not changed here.

## Implementation Approach

1. Measure the browser half of the recipe before writing it.
2. Add the path as data.
3. Generalise the Replicate provider into a factory and register MAXIM.
4. Build the client's third mode in two steps: first the upload, panel and watchdog; then the gamma result and live re-tune.
5. Prove the browser flow end to end.
6. Correct the documentation.
7. Ship dark and smoke it as a maintainer behind the DB pause.
8. Leave the privacy notice and activation for after the DPA.

Every client branch keys on the **provider** (rule F4), never on the path id.

## Critical Implementation Details

- **Keep the long edge at exactly 1536 for larger photos.** MAXIM compiles per padded input shape: 69–79 s for a first call at a shape, against about 30 s for a repeat on a warm instance. With the long edge fixed at 1536, only the short side varies (in steps of 64 after padding), so a warm instance sees few shapes. Do not shrink further "for safety".
- **Decode the MAXIM output once and keep the pixels.** Live re-tune applies a fresh LUT to a copy of the cached raw `ImageData` (1.77 MP × 4 ≈ 7 MB). Never re-fetch or re-decode on a slider move. Each render mints a new object URL. Revoke the previous one when the next is published, and revoke the last on teardown, using the revoke-prior pattern `useCloudJob.ts:396-404` recommends for decoupled minting.
- **Phase 1's outcome sets the resampler (owner decision 2026-12-22).** Phase 1 took the stop branch (`evaluations/parity.md`, commit `9967be6`): canvas scaling missed the rated inputs on 8 of 8, and canvas sampling put S17-04's Auto gamma on the other side of the 0.005 highlight guard. Chromium's full-size decode is bit-identical to the rated decode, so Phase 4 takes no canvas scaling anywhere on the MAXIM path, for the upload or for the Auto sampler.
  - Read the decoded image 1:1, in strips of at most 512 rows (`drawImage` with a source rectangle at its own size, then `getImageData`). No canvas grows past 16.7 MP, which is iOS Safari's area cap; three of the eight tuning photos exceed it.
  - Downscale with a port of Pillow 12.3's `libImaging/Resample.c` for 8-bit images: a horizontal pass, then a vertical pass, with an 8-bit intermediate, Lanczos (a = 3) support scaled by the reduction factor, and 22-bit fixed-point coefficients with Pillow's rounding.
  - Bit-exactness is the contract. A float re-implementation that is "close" fails it: the gate compares against Pillow's bytes.

## Phase 1: Measure the browser recipe against the rated inputs

### Overview

Free, local, and with no app code. Pre-registered question: does the app's browser half of the recipe (decode, canvas downscale, PNG encode, Auto gamma) reproduce the inputs and gamma the owner rated in `verify-1`?

**If it fails, here is what it means.** A resampler failure means canvas scaling changes the noise MAXIM sees more than the rated recipe tolerated. Phase 4 then uses the Lanczos branch. A gamma failure means the browser's Auto gamma is not the gamma that was rated, which is a premise failure for the whole path. Stop and take it to the owner, and record the finding in this change's `frame.md`.

**Outcome (owner decision 2026-12-22).** The measurement took the stop branch (resampler FAIL 8/8, gamma FAIL on S17-01 and S17-04; `frame.md` § Browser parity). The owner chose a deterministic pipeline: Pillow-exact Lanczos from a full-size decode, for the upload and for MAXIM's Auto sampler. Phase 4 builds it and re-runs this script against the app's code (4.7) under a revised gamma rule.

### Changes Required:

#### 1. Parity script

**File**: `scripts/spikes/maxim-client-parity.ts`

**Intent**: In headless Chromium (Playwright, no network), load each tuning photo's `test-photos/private/s19/inputs/<pid>-common.jpg`, after checking its sha256 against `test-photos/private/s20/decoded/<pid>.json`. Then compare the browser half of the recipe with the spike.

**Contract**:

- **Inputs:** the 8 tuning photos S17-01 … -07 and -21 only. The s17-v2 holdout is never read.
- **Resampler measure:** redraw with the same canvas calls Phase 4 will use (sRGB context, white fill, `imageSmoothingQuality = "high"`) at **the spike input's exact size**, and encode PNG. Against `test-photos/private/maxim-cloud-path-spike/inputs/<pid>-<w>x<h>.png`, report the mean |Δ| on 0–255 and the grain ratio. Grain is `frame/measure.py`'s robust σ of luma minus its 3 × 3 box blur.
- **Gamma measure:** run the app's `sampleImageLuma` path in the page, then `computeLumaStats` and `recommendParams(…, "local")` from `src/lib/engines/auto-params.ts`. Build `buildGammaLut(γ)` and compare it entry by entry with the LUT `maxim-denoise.py:293-312` derives from `s20/decoded` and `s19/arms/control-full`.
- **Output:** `context/changes/maxim-cloud-path/evaluations/parity.json` and `parity.md`, numbers only. No image leaves `test-photos/private/`.
- **Pass rules, written before the run:**
  - **resampler:** mean |Δ| ≤ 0.5 and grain ratio within 0.90–1.10 on all 8;
  - **gamma:** max |ΔLUT| ≤ 1 on all 8.

### Success Criteria:

#### Automated Verification:

- The script runs and writes both artifacts: `systemd-run --user --scope -p MemoryMax=3G npx tsx scripts/spikes/maxim-client-parity.ts` — not run: needs Phase 1 output
- The script passes lint and format: `npx eslint scripts/spikes/maxim-client-parity.ts && npx prettier --check scripts/spikes/maxim-client-parity.ts` — not run: needs Phase 1 output

#### Manual Verification:

- The owner reads `parity.md` and confirms the branch it names: canvas, or Lanczos, or stop on gamma — surface: context/changes/maxim-cloud-path/evaluations/parity.md

**Implementation Note**: `/rune-implement` commits this phase once its automated checks pass. A Lanczos outcome changes Phase 4's resampler only. A gamma failure stops the plan here.

---

## Phase 2: Database — the `maxim` path, disabled

### Overview

One migration widens the provider CHECK and seeds the path disabled and inactive. Nothing a user sees changes.

### Changes Required:

#### 1. Migration

**File**: `supabase/migrations/20261222120000_maxim_path.sql`

**Intent**: Admit provider `replicate-maxim` and seed the `maxim` row, with a header in the style of `20261205120000` (WHAT, the estimate's derivation, why the row is disabled until a DPA exists).

**Contract**:

```sql
alter table public.cloud_paths drop constraint cloud_paths_provider_check;  -- no `if exists`, as in 20261205120000
alter table public.cloud_paths
  add constraint cloud_paths_provider_check check (provider in ('replicate', 'openai', 'replicate-maxim'));
insert into public.cloud_paths (id, label, provider, enabled, is_active, est_cost_usd, daily_cap, monthly_cap)
values ('maxim', 'MAXIM denoise (Replicate)', 'replicate-maxim', false, false, 0.0200, 3, 30)
on conflict (id) do nothing;
```

#### 2. Integration tests

**File**: `tests/jobs.rls.test.ts`

**Intent**: Pin the seed and the CHECK.

**Contract**:

- The `maxim` row reads back disabled, inactive, `replicate-maxim`, `0.0200`, 3 and 30.
- An update to an unknown provider value is rejected by the CHECK.
- `admit_cloud_job` with `p_path_id = 'maxim'` returns `no_path` while the row is disabled.

### Success Criteria:

#### Automated Verification:

- The migration applies on a clean local database: `npx supabase db reset` — not run: writes
- The integration suite passes, including the new cases: `npx vitest run tests/jobs.rls.test.ts` — not run: needs the local Supabase stack after `db reset` (writes)
- Formatting holds: `npx prettier --check tests/jobs.rls.test.ts` — not run: needs Phase 2 output (owner decision 2026-12-22, review F1: Prettier has no SQL parser and the repo has no SQL formatter, so the migration is checked by 2.1 alone)

#### Manual Verification:

- After `db reset`, `/admin/cloud` (local, as an admin uuid) lists `maxim` as disabled, with provider `replicate-maxim`, and Bread is still active — surface: supabase/migrations/20261222120000_maxim_path.sql

**Implementation Note**: The local `db reset` deletes the local dev database. Confirm with the owner before running it (`.claude/skills/run-local-stack/SKILL.md`, "Cleaning up").

---

## Phase 3: Edge — the `replicate-maxim` provider

### Overview

Turn Bread's Replicate provider into a factory, keep Bread byte-identical, and register MAXIM.

### Changes Required:

#### 1. Shared MAXIM input module

**File**: `src/lib/services/maxim.ts`

**Intent**: A dependency-free module, like `src/lib/services/bread.ts`, importable by both the app and the Edge Function. It holds the pinned version, the model name, the input builder and the shared long-edge bound.

**Contract**:

- `MAXIM_VERSION = "494ca4d578293b4b93945115601b6a38190519da18467556ca223d219c3af9f9"` (the only version, created 2022-04-23; `scripts/spikes/maxim-denoise.py:41-42`).
- `MAXIM_MODEL = "Image Denoising"`.
- `buildMaximInput(imageUrl) → { model, image }`.
- `MAXIM_MAX_LONG_EDGE = 1536`.
- No `@/` imports and no Deno or npm-specific API (lesson #4).

#### 2. Provider factory and registry

**File**: `supabase/functions/enhance/providers.ts`

**Intent**: Extract the Replicate prediction provider into a factory parameterised by id, version and input builder. Rebuild `replicateProvider` (Bread) from it with today's behaviour, add `maximProvider` (`id: "replicate-maxim"`), register both, and update the header comment, which today says two providers.

**Contract**:

- `replicatePredictionProvider({ id, version, buildInput(sourceUrl, job) })` returns `CloudProvider<ReplicatePrepared>`, with the existing `prepare`, `start` (webhook and `webhook_events_filter`, burst retry, bounded error detail, `ProviderStartError` classification) and `cancel`.
- Bread's create body stays exactly `{version: BREAD_VERSION, input: buildBreadInput(...), webhook, webhook_events_filter}`.
- MAXIM's create body is `{version: MAXIM_VERSION, input: {model: "Image Denoising", image: sourceUrl}, webhook, webhook_events_filter: ["completed"]}`, and its `modelVersion` is `MAXIM_VERSION`.
- `PROVIDERS` gains `"replicate-maxim"`.

#### 3. Deno tests

**File**: `supabase/functions/enhance/start-core.test.ts`

**Intent**: Pin the registry and both bodies through the existing fakes.

**Contract**:

- `resolveProvider(PROVIDERS, "replicate-maxim")` is the MAXIM provider, and it is async.
- A MAXIM start sends exactly the body above and records the prediction id.
- The Bread body is unchanged (regression).
- A MAXIM `cancel` posts to `…/predictions/<id>/cancel`.
- A missing token fails MAXIM in `prepare`, before the claim.

### Success Criteria:

#### Automated Verification:

- Deno type check passes: `deno check --config supabase/functions/enhance/deno.json supabase/functions/enhance/` — at planning: exit 0
- Deno tests pass, including the new cases: `deno test --config supabase/functions/enhance/deno.json supabase/functions/enhance/` — at planning: exit 0 (the new cases land in this phase)
- The app's type check passes with the shared module: `npm run typecheck` — at planning: exit 0
- The unit suite passes: `npm run test:unit` — at planning: exit 0

#### Manual Verification:

- A reviewer reads the factory diff and confirms Bread's create body and error mapping did not change — surface: supabase/functions/enhance/providers.ts

**Implementation Note**: On this machine `deno` is `~/.deno/bin/deno`. CI has it on PATH.

---

## Phase 4: Enhance UI — MAXIM mode, upload and watchdog

### Overview

The third client mode, keyed on the provider. It covers the EXIF-free PNG upload at Bread's size (Pillow-exact Lanczos, owner decision 2026-12-22), the gamma-only panel with Local's Auto rule on a deterministic sample, no Bread params, the 600 s watchdog, and the copy that is true for MAXIM. The gamma result comes in Phase 5.

### Changes Required:

#### 1. Path mode

**File**: `src/lib/cloud-path-mode.ts`

**Intent**: Replace "generative or Bread" with an explicit mode per known provider, so an unknown provider can never get Bread's raw-bytes upload.

**Contract**:

- `cloudPathMode(path)` returns `"generative" | "maxim" | "bread" | "unavailable"`: `openai` → generative, `replicate-maxim` → maxim, `replicate` → bread, anything else or `null` → unavailable.
- `isGenerativeEditPath` keeps its meaning.
- `convertResubmitPathId` allows only the `bread` mode.
- `processingWatchdogMsFor(mode)` returns `MAXIM_PROCESSING_WATCHDOG_MS = 600_000` for maxim, and `PROCESSING_WATCHDOG_MS` otherwise.
- The comment at `:3-9` is extended to the third mode.

**File**: `src/components/hooks/cloud-job-decisions.ts`

**Intent**: `isCloudUnavailable` also treats an unknown provider as unavailable, so create-job is never called for it.

**Contract**: A provider absent from the mode map makes it return true.

#### 2. Upload preparation

**Files**:

- `src/lib/engines/redraw-bound.ts`: adds `maximUploadSize(width, height)` per Definitions (the long-edge rule; short side rounded up so the aspect never grows; never upscales).
- `src/lib/engines/canvas-helpers.ts`:
  - adds `readImageRgba(img)`: the decoded image read 1:1 in strips of at most 512 rows onto an sRGB, white-filled canvas, returning its RGBA pixels with no scaling;
  - adds `drawMaximPng(img, size)`: `readImageRgba`, then `lanczosResize` to `size`, then `putImageData`, encoded `image/png`;
  - adds `redrawToMaximPng(file)`: decode, then `drawMaximPng(img, maximUploadSize(...))`, named `<base>.png`. (owner decision 2026-12-22)
- `src/lib/services/cloud-upload.client.ts`: adds `prepareMaximUpload`.
- `src/lib/engines/lanczos.ts`: `lanczosResize(rgba, width, height, outWidth, outHeight)`, a DOM-free port of Pillow's 8-bit Lanczos resample (see Critical Implementation Details). It leaves alpha opaque, and it is used for both the upload and the Auto sampler (owner decision 2026-12-22).
- `src/lib/engines/auto-params.client.ts`: adds `sampleMaximLuma(img)`: `readImageRgba`, then `lanczosResize` to the same ≤ 512 px size `sampleImageLuma` picks, then `computeLumaStats`. `sampleImageLuma` and Local stay unchanged (owner decision 2026-12-22).
- `scripts/spikes/maxim-client-parity.ts`: adds an `--app` mode that bundles the app's `drawMaximPng` and `sampleMaximLuma` and calls `drawMaximPng` at each rated input's exact size. It writes `evaluations/parity-app.json` and `parity-app.md`, records the time per photo, and refuses to overwrite.
  - The resampler rule is unchanged.
  - The gamma rule is revised (owner decision 2026-12-22, set after Phase 1's measurement): max |ΔLUT| ≤ 2 on all eight, and the highlight-guard decision (`clipRatio > 0.005`) the same as the rated one on all eight.

**Intent**: Every MAXIM photo leaves the browser as a metadata-free PNG at Bread's size, prepared before create-job, so a failure costs no cap slot.

**Contract**: `prepareMaximUpload(file): Promise<File>`. `submitCloudJob` re-validates the result (25 MB) as it does today. A redraw failure is `prepareFailed` with no job.

#### 3. Parameters

**Files**:

- `src/lib/engines/auto-params.ts`: adds `PARAM_RANGES.maxim = { gamma: <same values as local.gamma> }` and `recommendMaximGamma(stats)`, which returns `recommendParams(stats, "local").gamma`. On the maxim mode the workspace feeds it `sampleMaximLuma` stats, not `sampleImageLuma` (owner decision 2026-12-22).
- `src/lib/engines/types.ts`: adds `MaximParams { gamma: number }`.
- `src/components/enhance/param-panel-helpers.ts`: lets `ParamKey` and the type guards accept `MaximParams`.

**Intent**: The MAXIM panel shows one gamma slider with exactly Local's range and Auto, and no "Provisional" note.

**Contract**: `isBreadParams(MaximParams)` is false, so the provisional note never shows.

#### 4. Workspace and watchdog wiring

**Files**:

- `src/components/enhance/EnhanceWorkspace.tsx`: on the maxim mode, holds `maximParams` and its override set; `applyAuto` and reset include them; `submitCloud` sends `{ pathId, prepare: prepareMaximUpload }` with no params; the panel gets `PARAM_RANGES.maxim`; the cold-start line uses the MAXIM copy; the resolution note says "Original" on both redraw paths.
- `src/components/hooks/useCloudJob.ts`: adds a `processingWatchdogMs` argument (default `PROCESSING_WATCHDOG_MS`) that arms the processing budget. The doc comment names both budgets.
- `src/lib/enhance-strings.ts`: adds a `maxim` block (cold-start hint, the gamma-fallback note for Phase 5) and MAXIM landing overrides through `landingCopyFor`.

**Intent**: Wire the mode through the island without touching the Sunburst or Bread branches.

**Contract**:

- `landingCopyFor` keys on the mode.
- On `maxim` it replaces only:
  - the cold-boot FAQ answer: about a minute usually, up to about 8 minutes after a quiet period;
  - the file-types answer: photos over 1536 px are scaled down in the browser, and the result is at most 1536 px.
- The "Is my photo uploaded anywhere?" answer stays the base text until Phase 9.
- `resolutionNote`'s last parameter becomes `resizedBeforeUpload: boolean`.

#### 5. Unit tests

**Files**:

- `tests/cloud-path-mode.test.ts`: the mode table, unknown provider → unavailable, Convert-to-RGB on Bread only, the watchdog per mode.
- `tests/canvas-redraw-bound.test.ts`: every `maximUploadSize` row in Definitions.
- `tests/cloud-upload.client.test.ts`: the maxim request carries no `gamma` or `strength`.
- `tests/auto-params.test.ts`: `PARAM_RANGES.maxim.gamma` equals `PARAM_RANGES.local.gamma`, and `recommendMaximGamma` equals Local Auto's gamma.
- `tests/cloud-timings.test.ts`: the MAXIM budget is ≥ 1.25 × the measured 460 s cold call, and ≥ the default.
- `tests/landing-copy.test.ts`: the maxim overrides, with base text kept elsewhere.
- `tests/param-panel-helpers.test.ts`: the guards on `MaximParams`.
- `tests/lanczos.test.ts`, `tests/fixtures/lanczos/`: `lanczosResize` matches Pillow 12.3's `Image.resize(size, Image.LANCZOS)` byte for byte. The fixtures are small synthetic RGB images and their Pillow outputs: 4×, 2.6× and 1.003× reductions, one axis only, and a 1-pixel-wide case. A README records the generating command (owner decision 2026-12-22).

**Intent**: Pin every Definitions row this phase implements.

**Contract**: The new cases fail before the code and pass after.

### Success Criteria:

#### Automated Verification:

- Targeted unit tests pass: `npx vitest run tests/cloud-path-mode.test.ts tests/canvas-redraw-bound.test.ts tests/cloud-upload.client.test.ts tests/auto-params.test.ts tests/cloud-timings.test.ts tests/landing-copy.test.ts tests/param-panel-helpers.test.ts tests/lanczos.test.ts` — at planning: exit 0 (the new cases land in this phase; `tests/lanczos.test.ts` is created here)
- The full unit suite passes: `npm run test:unit` — at planning: exit 0
- Types and lint pass: `npm run typecheck && npm run lint` — at planning: exit 0
- Formatting holds: `npm run format:check` — at planning: exit 0
- Phase 1's parity script, re-run against the app's MAXIM redraw and sampler, passes the resampler rule and the revised gamma rule: `systemd-run --user --scope -p MemoryMax=3G npx tsx scripts/spikes/maxim-client-parity.ts --app` — not run: needs Phase 4 output (owner decision 2026-12-22)

#### Manual Verification:

- With `maxim` active on the local stack, the Cloud panel shows one "Brightness (gamma)" slider with Local's Auto value (computed on the deterministic sample, so it may be one p50 level from Local's; owner decision 2026-12-22), and no strength slider or Provisional note — surface: src/components/enhance/EnhanceWorkspace.tsx, src/lib/engines/auto-params.ts
- The MAXIM landing FAQ wording reads true to the owner — surface: src/lib/enhance-strings.ts

**Implementation Note**: Local checks need `maxim` active. Use `update_cloud_path` on the local stack only, as the Sunburst spec does (`tests/e2e/sunburst-generative-edit.spec.ts:94-161`), and restore Bread afterwards.

---

## Phase 5: Enhance UI — the gamma result and live re-tune

### Overview

The browser applies the rated gamma to the MAXIM output, shows it in the slider and Download, and re-applies it when the slider moves, without a request.

### Changes Required:

#### 1. Pure LUT application

**File**: `src/lib/engines/image-helpers.ts`

**Intent**: A DOM-free `applyGammaLut(data, lut)` that writes RGB through the LUT and keeps alpha, unit-testable under Node.

**Contract**: It returns a new `Uint8ClampedArray` and never mutates its input, so the cached raw pixels survive every render.

#### 2. Gamma orchestrator

**File**: `src/lib/services/cloud-gamma.client.ts`

**Intent**: Decode a cloud result to `ImageData` once (DOM), render a gamma to a JPEG q0.92 `Blob` (DOM), and wrap both in a never-throwing orchestrator with an injectable processor, in the shape of `maybePostprocessCloudResult`.

**Contract**:

- `renderGammaResult({ raw, gamma, processor? })` returns `{ blob, processed, fallbackReason }`.
- On any failure it returns the raw MAXIM blob, with a bounded, scrub-safe reason.

#### 3. Hook

**File**: `src/components/hooks/useCloudGamma.ts`

**Intent**: Given the raw result and the slider's live gamma, publish the latest render and discard stale ones. The first render of each result starts at once with the current gamma; later moves wait the debounce (owner decision 2026-12-22, Phase 5 review F1). It manages its own object URLs (revoke-prior), shows a fallback from its own object URL of the cached raw PNG (owner decision 2026-12-22, review F2), drops the published payload on Start over (review F3) and sends a Sentry warning on fallback, naming the consequence ("the result is shown without brightening").

**Contract**:

- Input: `{ enabled, afterUrl, blob, width, height, gamma, debounceMs }` (`afterUrl` for the pass-through, `debounceMs` = Local's 350 ms; owner decision 2026-12-22).
- Output: `{ afterUrl, blob, fallbackReason, rendering }`.
- `enabled: false` passes the input through untouched, so Bread and Sunburst are unchanged.

#### 4. Workspace

**File**: `src/components/enhance/EnhanceWorkspace.tsx`

**Intent**: On the maxim mode, feed `cloudJob`'s raw result, `maximParams.gamma` and `LOCAL_DEBOUNCE_MS` into `useCloudGamma`, which debounces re-tunes itself (owner decision 2026-12-22, Phase 5 review F1; was `useDebouncedValue(maximParams, LOCAL_DEBOUNCE_MS).gamma`). The slider and Download use its output.

**Contract**:

- `cloudResultReady` on maxim also requires the first render.
- The download name is `deriveDownloadName(sourceName, blob.type)`.
- On fallback, the `maxim.gammaFallbackNote` line shows beside Download.
- No slider or Auto action calls create-job (the S-12 cost-safety invariant).

#### 5. Unit tests

**Files**:

- `tests/image-helpers.test.ts`: `applyGammaLut` maps RGB, keeps alpha and leaves its input intact; γ = 1 is the identity.
- `tests/cloud-gamma.test.ts`: success; fallback on a processor throw; a reason that is bounded and URL-free; latest-wins when two renders resolve out of order.

**Intent**: Pin the result and live re-tune rows of Definitions.

**Contract**: The latest-wins logic lives in a pure helper the hook uses, so Node can test it.

### Success Criteria:

#### Automated Verification:

- Targeted unit tests pass: `npx vitest run tests/image-helpers.test.ts tests/cloud-gamma.test.ts` — not run: needs Phase 5 output (`tests/cloud-gamma.test.ts` is created here)
- The full unit suite passes: `npm run test:unit` — at planning: exit 0
- Types and lint pass: `npm run typecheck && npm run lint` — at planning: exit 0
- The production build contains the new copy: `npm run build && grep -rl "gammaFallbackNote\|up to about 8 minutes" dist/client/_astro/` — not run: writes

#### Manual Verification:

- On the local stack with a stubbed callback, a dark result renders brighter than the raw output, and moving the slider re-brightens it within about half a second with no network request in DevTools — surface: src/components/hooks/useCloudGamma.ts, src/components/enhance/EnhanceWorkspace.tsx
- Download saves the same image the slider shows, as `.jpg` — surface: src/components/enhance/EnhanceWorkspace.tsx

---

## Phase 6: On the MAXIM path, the photo leaves the browser as an EXIF-free PNG of at most 1536 px, and its result renders brightened, re-brightening on the slider without a new job

### Overview

E2E phase, driven by `/rune-e2e`. The one browser-level risk is the MAXIM recipe end to end: auth, admission, the signed PUT, the stubbed `/callback`, Realtime, and the client gamma. Phases 4–5 build the feature.

### Changes Required:

**Files**:

- `tests/e2e/maxim-denoise-path.spec.ts`: the spec. It activates `maxim` through `update_cloud_path` and restores the original paths in cleanup, as the Sunburst spec does. It uploads a fixture with GPS EXIF and a long edge over 1536, and checks the PUT body: PNG signature, long edge ≤ 1536, no metadata chunks. It flips the row to processing, posts a signed callback whose output is a dark PNG fixture, asserts the slider renders an after-image brighter than the fixture, and moves the brightness slider. It then asserts that the after-image changes and that exactly one create-job request was made.
- `tests/e2e/fixtures/`, `tests/e2e/fixtures/README.md`: any new synthetic fixture, with its provenance recorded.
- `src/components/ui/slider.tsx`: forwards `aria-label` to each thumb, the element with `role="slider"`. Radix had left it on the root `<span>`, so no parameter slider had an accessible name and the spec could not locate the brightness slider by role (owner decision 2026-12-22).
- `playwright.config.ts`, `tests/e2e/RULES.md`: the spec gets its own `cloud-maxim` project, chained after `cloud-sunburst`, because it switches the active path and holds port 8787.

**Intent**: One reviewed spec for one risk, reusing `tests/e2e/helpers/replicate-stub.ts` and `tests/e2e/helpers/fixture-server.ts`.

**Contract**: Locators are `getByRole`/`getByLabel` first, there is no `waitForTimeout`, and cleanup restores `cloud_paths` exactly (`tests/e2e/RULES.md`).

### Success Criteria:

#### Automated Verification:

- The spec passes against the served stack: `npx playwright test tests/e2e/maxim-denoise-path.spec.ts` — not run: needs Phase 5 output
- The whole E2E suite still passes: `npm run test:e2e` — not run: external (needs the local Supabase stack and a served `enhance` function, `context/foundation/test-plan.md` §6.3)

#### Manual Verification:

- A staged deliberate break fails the spec: re-apply Bread's raw-bytes upload on the maxim mode, and separately skip the gamma render — surface: tests/e2e/maxim-denoise-path.spec.ts

**Implementation Note**: `/rune-e2e` drives this phase: one reviewed test, proven by a single-spec run and a staged deliberate break. `/rune-implement` hands it off.

---

## Phase 7: Correct every pointer

### Overview

Every live document that lists the Cloud AI paths or providers names `maxim`, its dark state and its DPA gate (lesson `lessons.md:245-250`). First grep for the old phrasing: "`bread` and `sunburst`", "`replicate` for `bread`", "('replicate', 'openai')", "Two providers".

### Changes Required:

**Files**:

- `AGENTS.md`: §"Cloud AI cost protection" (per-path list, the provider CHECK now has three values, `maxim` seeded disabled pending a Replicate DPA) and the §Product paragraph (a third path).
- `idea-notes.md`: the Minimum Feature Set Cloud bullet (MAXIM built dark, activation after DPA).
- `context/foundation/production-config.md`: a "MAXIM path — rollout" section, pointing at Phase 8's steps and `evaluations/rollout.md`, without restating them.
- `context/foundation/test-plan.md`: the R1 note for the MAXIM async path and the new E2E spec.
- `context/foundation/cloud-live-smoke.md`: a "MAXIM (async path)" section: what differs from Bread (model input, 600 s watchdog, PNG upload).

**Intent**: No live document keeps claiming two paths or two providers.

**Contract**: Each edit cites the canonical home instead of restating where it can (`AGENTS.md` keeps its "Verify this paragraph against `supabase/migrations/`" line).

### Success Criteria:

#### Automated Verification:

- The old path list is gone from `AGENTS.md`: `! grep -nE '\(.bread. and .sunburst.\)' AGENTS.md` — at planning: exit 1 — expected until Phase 7
- The provider header no longer says two: `! grep -n 'Two providers are registered' supabase/functions/enhance/providers.ts` — at planning: exit 1 — expected until Phase 3
- Formatting holds: `npm run format:check` — at planning: exit 0

#### Manual Verification:

- The owner reads the `AGENTS.md` cost-protection paragraph and confirms it matches the migrations — surface: AGENTS.md

---

## Phase 8: Dark production rollout and hosted smoke

### Overview

Ship the migration and code with `maxim` disabled. Then prove the hosted path as a maintainer, behind the DB pause, with licensed tuning photos only, and switch back to Sunburst. No user photo reaches Replicate. Every step changes production or spends money, so each needs the owner.

**Where the records land.** `master` is PR-only and rebase-merge rewrites branch SHAs. Everything after the merge goes into a follow-up PR from `master`, citing master SHAs only (lesson `lessons.md:280-285`).

### Changes Required:

**File**: `context/changes/maxim-cloud-path/evaluations/rollout.md`

**Intent**: The dated record of the rollout and the smoke.

**Contract**: Sections in order:

**Rollout steps:**

1. `npx supabase db push --dry-run` lists only `20261222120000_maxim_path.sql`.
2. `npx supabase db push`.
3. Merge, then confirm the `deploy` job succeeded for the merge commit.
4. `npx supabase secrets list` shows `REPLICATE_API_TOKEN`, `REPLICATE_WEBHOOK_SIGNING_SECRET` and `EDGE_FUNCTION_URL`, names only. The signing secret is compared by hash with Replicate's real `GET /v1/webhooks/default/secret`, and no value is printed.

**Smoke, under the DB pause:**

1. Tick the DB pause in `/admin/cloud`.
2. Enable and activate `maxim`.
3. As a maintainer, submit:
   - (a) one licensed tuning photo after idle (cold);
   - (b) a second one warm;
   - (c) a third, then Start over mid-processing.
4. Re-activate `sunburst`, untick the pause, and confirm the public page shows Sunburst again.

**Checks per job:**

- the prediction's `webhook` is set (single-resource GET);
- `predict_time` and `total_time`, and the billed cost against the $0.0200 estimate;
- (a) and (b) render with the gamma applied, within 600 s;
- (c) shows `canceled` on Replicate.

**Verdict:** ready for activation once Phase 9 lands, or the hold reason.

### Success Criteria:

#### Automated Verification:

- The migration is applied to production: `npx supabase db push` — artifact: `context/changes/maxim-cloud-path/evaluations/rollout.md` — not run: external
- (paid) The maintainer smoke runs three MAXIM jobs on licensed tuning photos, at about $0.006–0.018 each under a $0.10 cap the owner approves at the time. The maintainer submits through the app — artifact: `context/changes/maxim-cloud-path/evaluations/rollout.md` — not run: paid

#### Manual Verification:

- The dry run lists only the new migration — surface: context/changes/maxim-cloud-path/evaluations/rollout.md
- The deploy job succeeded for the merge commit — surface: context/changes/maxim-cloud-path/evaluations/rollout.md
- The signing secret matches Replicate's real account secret, and `EDGE_FUNCTION_URL` is set — surface: context/changes/maxim-cloud-path/evaluations/rollout.md
- Smoke checks (a)–(c) pass, and the public page is back on Sunburst with the pause off — surface: context/changes/maxim-cloud-path/evaluations/rollout.md

---

## Phase 9: Privacy notice and activation

### Overview

**Blocked until Replicate signs a DPA with SCCs (Module 2) for this account.** The owner's inquiry to legal@replicate.com is open (`research.md:302-304`). The owner unblocks it by recording the signed DPA's date and transfer basis in `change.md` Notes. Until then this phase is not started, and `maxim` stays disabled.

### Changes Required:

#### 1. Privacy notice

**File**: `src/pages/privacy.astro`

**Intent**: Name Replicate as a processor, as the OpenAI entry does:

- what is sent: an EXIF-free PNG of at most 1536 px, with no e-mail, account id or IP;
- where it is processed: the United States;
- how long Replicate keeps it, checked against Replicate's terms on the day of the edit;
- the transfer basis: the DPA's SCCs.

Remove the "switched off" paragraph.

**Contract**: The "Where your data goes" list and the transfers paragraph. Retention and transfer facts carry the date they were checked.

#### 2. Pin

**File**: `tests/privacy-page.test.ts`

**Intent**: The "switched off" pin becomes a pin that Replicate is listed and its entry names the transfer basis.

**Contract**: The processor list in the second test includes "Replicate".

#### 3. Landing FAQ

**File**: `src/lib/enhance-strings.ts`

**Intent**: The MAXIM override of "Is my photo uploaded anywhere?" says the browser redraws the photo as a PNG without location or camera data, at most 1536 px, sends it to Replicate, and gives the retention.

**Contract**: The maxim branch of `landingCopyFor`. `tests/landing-copy.test.ts` pins that it names Replicate.

### Success Criteria:

#### Automated Verification:

- The privacy pins pass with Replicate listed: `npx vitest run tests/privacy-page.test.ts tests/landing-copy.test.ts` — at planning: exit 0 (the new pins land in this phase)
- The full unit suite passes: `npm run test:unit` — at planning: exit 0

#### Manual Verification:

- The owner records the signed DPA (date, SCC module) in `change.md` Notes before this phase starts — surface: context/changes/maxim-cloud-path/change.md
- The owner reads the new `/privacy` Replicate entry and approves it — surface: src/pages/privacy.astro
- After the merge deploys, the owner activates `maxim` in `/admin/cloud`, when they choose — surface: context/changes/maxim-cloud-path/evaluations/rollout.md

---

## Testing Strategy

### Unit Tests:

- **Deno** (`start-core.test.ts`): the MAXIM registry entry, the MAXIM create body, Bread's unchanged body, `cancel`, and prepare-time token failure.
- **Vitest:**
  - the mode table, with unknown → unavailable;
  - every `maximUploadSize` boundary in Definitions;
  - no params on a maxim create-job;
  - gamma range and Auto parity with Local;
  - watchdog budgets;
  - `applyGammaLut` identity and alpha;
  - gamma orchestrator fallback and latest-wins;
  - landing and privacy copy pins.

### Integration Tests:

- `tests/jobs.rls.test.ts`: the seed row, the three-value CHECK, and `admit_cloud_job` returning `no_path` for the disabled `maxim`.

### E2E Tests:

- Phase 6: the MAXIM path end to end (metadata-free PNG ≤ 1536 px out, brightened result in, live re-tune with one create-job).

### Manual Testing Steps:

1. Phase 1: read `parity.md` and confirm the resampler branch.
2. Local stack with `maxim` active: one slider, Local's Auto, no Provisional note.
3. Stubbed result: brighter than raw, live re-tune, Download matches the slider.
4. Phase 8 smoke (a)–(c) on production behind the DB pause.

## Performance Considerations

- The redraw at 1536 px and the PNG encode are bounded work: about 3–5 MB, under the 25 MB bucket limit.
- One live re-tune is a 1.77 MP LUT pass plus a JPEG encode on the main thread, debounced at 350 ms, as Local re-renders are.
- The Pillow-exact Lanczos runs once per MAXIM submit and once for the Auto sample, on a full-size read in strips. The estimate is on the order of 1 s for a 12–24 MP source on a desktop; 4.7's run records the measured time. Every canvas stays under 16.7 MP.
- The cold path is the user-visible cost: up to about 8 minutes after idle, stated in the copy. Warm calls take about 30–90 s end to end.

## Migration Notes

- `20261222120000_maxim_path.sql` only adds a CHECK value and a disabled row, so it is safe to apply before the merge (Phase 8, step 2).
- Revert: disable `maxim` in the panel. The row cannot be deleted once a job references it, because `jobs.path_id` has a foreign key.
- No existing row changes. `jobs.path_id` keeps its `'bread'` default.

## References

- Frame brief and verification: `context/changes/maxim-cloud-path/frame.md`, `context/changes/maxim-cloud-path/evaluations/verify.md`
- Research and both spikes: `context/changes/maxim-cloud-path/research.md`
- Provider-addition precedent: `context/archive/2026-12-04-gpt-image-26-sunburst-delivery/plan.md` (Phases 1, 3, 4, 7)
- Spike recipe: `scripts/spikes/maxim-denoise.py:41-42`, `:293-312`; `scripts/spikes/maxim-recipe-blind.py`
- Seam: `supabase/functions/enhance/providers.ts:192-267`, `:426-442`; `src/lib/cloud-path-mode.ts:3-26`; `src/components/hooks/useCloudJob.ts:100-101`, `:340-388`

## Progress

> Convention: `- [ ]` pending, `- [x]` done, `- [-]` not applicable (` — n/a: <reason>` required). Append ` — <commit sha>` when a step lands. A Manual row takes ` — accepted at <full sha>` when a human confirms it. Do not rename step titles. See `references/progress-format.md`.

### Phase 1: Measure the browser recipe against the rated inputs

#### Automated

- [x] 1.1 The script runs and writes both artifacts — 9967be6
- [x] 1.2 The script passes lint and format — 9967be6

#### Manual

- [x] 1.3 The owner reads `parity.md` and confirms the branch it names — accepted at 7dda379cc9f034d1117a9c11548ebecd182a71c7

### Phase 2: Database — the `maxim` path, disabled

#### Automated

- [x] 2.1 The migration applies on a clean local database — 3a7e6eb
- [x] 2.2 The integration suite passes, including the new cases — 3a7e6eb
- [x] 2.3 Formatting holds — 3a7e6eb

#### Manual

- [x] 2.4 After `db reset`, `/admin/cloud` lists `maxim` as disabled, with provider `replicate-maxim`, and Bread is still active — accepted at 3a7e6eb7a703e49cf7ed2e1c80e49edaa40c421d

### Phase 3: Edge — the `replicate-maxim` provider

#### Automated

- [x] 3.1 Deno type check passes — a0b1408
- [x] 3.2 Deno tests pass, including the new cases — a0b1408
- [x] 3.3 The app's type check passes with the shared module — a0b1408
- [x] 3.4 The unit suite passes — a0b1408

#### Manual

- [x] 3.5 A reviewer confirms Bread's create body and error mapping did not change — accepted at a0b140859c37de8b848b67d5bf7c0daebeddd5c4

### Phase 4: Enhance UI — MAXIM mode, upload and watchdog

#### Automated

- [x] 4.1 Targeted unit tests pass — 23bb260
- [x] 4.2 The full unit suite passes — 23bb260
- [x] 4.3 Types and lint pass — 23bb260
- [x] 4.4 Formatting holds — 23bb260
- [x] 4.7 Phase 1's parity script, re-run against the app's MAXIM redraw and sampler, passes — 23bb260

#### Manual

- [x] 4.5 With `maxim` active locally, the Cloud panel shows one gamma slider with Local's Auto, and no strength slider or Provisional note — accepted at 3a9eaa8b157a7679f9e55c4f2234567022483517
- [x] 4.6 The MAXIM landing FAQ wording reads true to the owner — accepted at 23bb2605e6e5a007f81f35d2cfd40e4dadb94445

### Phase 5: Enhance UI — the gamma result and live re-tune

#### Automated

- [x] 5.1 Targeted unit tests pass — 9677168
- [x] 5.2 The full unit suite passes — 9677168
- [x] 5.3 Types and lint pass — 9677168
- [x] 5.4 The production build contains the new copy — 9677168

#### Manual

- [x] 5.5 A stubbed dark result renders brighter, and the slider re-brightens it with no network request — accepted at 3a9eaa8b157a7679f9e55c4f2234567022483517
- [x] 5.6 Download saves the same image the slider shows, as `.jpg` — accepted at 3a9eaa8b157a7679f9e55c4f2234567022483517

### Phase 6: On the MAXIM path, the photo leaves the browser as an EXIF-free PNG of at most 1536 px, and its result renders brightened, re-brightening on the slider without a new job

#### Automated

- [x] 6.1 The spec passes against the served stack — 3a9eaa8
- [x] 6.2 The whole E2E suite still passes — 3a9eaa8

#### Manual

- [x] 6.3 A staged deliberate break fails the spec — accepted at 3a9eaa8b157a7679f9e55c4f2234567022483517

### Phase 7: Correct every pointer

#### Automated

- [x] 7.1 The old path list is gone from `AGENTS.md` — ffebb85
- [x] 7.2 The provider header no longer says two — ffebb85
- [x] 7.3 Formatting holds — ffebb85

#### Manual

- [x] 7.4 The owner confirms the `AGENTS.md` cost-protection paragraph matches the migrations — accepted at ffebb8524a177adc1b28b16bacc228edb3ce6c19

### Phase 8: Dark production rollout and hosted smoke

#### Automated

- [x] 8.1 The migration is applied to production — 5194bb7
- [x] 8.2 (paid) The maintainer smoke runs three MAXIM jobs on licensed tuning photos — 5194bb7

#### Manual

- [x] 8.3 The dry run lists only the new migration — accepted at 64ce425f67c94cfc2baa2fd0ccdcf0b155865ea8
- [x] 8.4 The deploy job succeeded for the merge commit — accepted at 64ce425f67c94cfc2baa2fd0ccdcf0b155865ea8
- [x] 8.5 The signing secret matches Replicate's real account secret, and `EDGE_FUNCTION_URL` is set — accepted at 64ce425f67c94cfc2baa2fd0ccdcf0b155865ea8
- [x] 8.6 Smoke checks (a)–(c) pass, and the public page is back on Sunburst with the pause off — accepted at 64ce425f67c94cfc2baa2fd0ccdcf0b155865ea8

### Phase 9: Privacy notice and activation

#### Automated

- [ ] 9.1 The privacy pins pass with Replicate listed
- [ ] 9.2 The full unit suite passes

#### Manual

- [ ] 9.3 The owner records the signed DPA in `change.md` Notes before this phase starts
- [ ] 9.4 The owner approves the new `/privacy` Replicate entry
- [ ] 9.5 After the merge deploys, the owner activates `maxim` in `/admin/cloud`, when they choose
