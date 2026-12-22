---
date: 2026-12-15T21:09:01+01:00
researcher: Claude (Opus 5.5)
git_commit: dca8d9ad07fb5a0979bda99f2062af09f8cf83f2
branch: maxim-cloud-path
repository: Piotr-Miller/lumina-clean-ai
topic: "What has to change for MAXIM to become the Replicate Cloud AI path in /admin/cloud, in place of Bread"
tags: [research, codebase, cloud-ai, edge-function, providers, cloud-paths, admin, maxim, replicate]
status: complete
last_updated: 2026-12-15
last_updated_by: Claude (Opus 5.5)
---

# Research: What has to change for MAXIM to become the Replicate Cloud AI path in /admin/cloud, in place of Bread

**Date**: 2026-12-15T21:09:01+01:00
**Researcher**: Claude (Opus 5.5)
**Git Commit**: dca8d9ad07fb5a0979bda99f2062af09f8cf83f2
**Branch**: maxim-cloud-path
**Repository**: Piotr-Miller/lumina-clean-ai

## Research Question

The owner wants google-research/maxim ("Image Denoising", on Replicate) to become a Cloud AI path chosen in `/admin/cloud`. It replaces Bread as the Replicate path, and GPT-Image-2.6 Sunburst stays (`change.md`). What does the codebase offer today, and what would have to change? The areas are the Edge Function provider seam, the database paths and caps, the admin panel, the client UI and post-processing, and the spike's recipe for tiling and gamma.

Scope: the code paths a new provider touches, plus the spike's recipe and the history that constrains it. Depth: architecture and edge cases. Two questions are external and go to `/rune-spike` (see Open Questions): the weights licence, and whether one MAXIM call holds a frame of Bread's size.

Lessons: 2 of 41 entries in `context/foundation/lessons.md` apply to `research`. One of them, _A fixture that fails to reproduce a live defect…_ (`lessons.md:166-171`), bears on this question: start from the artifact that was rated and ablate one property at a time. Here that artifact is gate 2's recipe. The other, _Count what an author would fix…_ (`lessons.md:273-278`), is about review tooling and does not bear on it.

## Summary

- **The database and the admin panel are ready for a third path.** One migration covers it: widen `cloud_paths_provider_check` and insert a `maxim` row, disabled. Admission (`admit_cloud_job`), usage (`read_cloud_usage`) and the panel all read the paths from the table. None of them hardcodes `bread`.
- **The Edge Function seam is built for one billable call per job.** The `replicate` provider is hard-wired to Bread (`BREAD_VERSION`, `buildBreadInput`). The single `jobs.replicate_prediction_id` is assumed throughout:
  - `ProviderStart`;
  - `recordJobPrediction`;
  - the 409 and cross-check in `/callback`;
  - `/cancel`;
  - the E2E stubs.
- **A MAXIM row stored as `provider='replicate'` would run Bread.** MAXIM needs its own provider value.
- **The Edge Function cannot do pixel work.** It has no image codec, 2 s of CPU per request (`waitUntil` does not extend it), 256 MB of memory and 150 s of wall clock on the Free plan. That rules out stitching tiles and applying a gamma LUT there. The browser already does such work: the chroma post-pass, and the Local engine's LUT.
- **The client knows two Cloud modes, picked by provider:** generative (`openai`) or not. Every non-generative path is treated as Bread:
  - Bread's two sliders, with Bread params sent;
  - the original bytes uploaded, EXIF and GPS included;
  - Bread's cold-start copy;
  - a single 300 s processing watchdog.
- **The rated recipe is MAXIM on the full frame, then Local Auto's gamma LUT.** The spike cut 1024 px tiles at a 960 px step and stitched them with a 64 px linear ramp. That took 12–35 tiles, $0.07–0.19 and 5.5–15.4 min per photo when run one after another. Gate 2 showed the result downscaled to Bread's size (long edge 1536 px). Local Auto's γ reaches 1.8, while the create-job schema caps gamma at 1.5.
- **Applying the gamma in the browser after download reproduces the rated recipe exactly** (`buildGammaLut` with `recommendParams(stats,"local").gamma`, computed on the source). It needs no server parameter, and the user can re-tune it for free.
- **The privacy notice is a hard blocker, and it is not code.** `/privacy` says Bread on Replicate "is switched off … will not be switched back on before this notice is updated". The test pins this as the "owner decision 2026-12-06: no DPA, so no transfer". Sending photos to Replicate again needs a decision about a Replicate DPA and the transfer basis, and then new wording.
- **The biggest design choice is where the denoise runs and at what size.**
  - Full frame, as rated: many predictions per job, and a new orchestration in the Edge Function or elsewhere.
  - Bread's size, by downscaling before MAXIM: possibly one prediction per job, which fits today's async seam. This is a different recipe from the one rated. Whether one T4 call holds about 1.6–1.8 MP is unknown.

## Detailed Findings

### 1. Edge Function provider seam (`supabase/functions/enhance/`)

- **The contract.** `ProviderStart` is either `{kind:"async"; predictionId; modelVersion}` or `{kind:"sync"; bytes; contentType; modelVersion}` (`supabase/functions/enhance/providers.ts:49-51`). `CloudProvider` has `id` (matching `cloud_paths.provider`), `mode`, an optional `prepare` (before the claim, must not bill), `start` (the billable call) and an optional `cancel(predictionId)` (`providers.ts:84-99`).
- **The registry.** `PROVIDERS = { [replicateProvider.id]: …, [openaiProvider.id]: … }` (`providers.ts:426-429`). `resolveProvider` uses `Object.hasOwn` (`providers.ts:437-442`). `/start` reads the job joined with `cloud_paths!inner(provider)`, bounded to 1.5 s (`supabase/functions/enhance/start-core.ts:38`, `:274-294`). An unknown provider fails the job as `start_failed` before the claim (`start-core.ts:152-159`).
- **Bread is hard-wired into the `replicate` provider** (`providers.ts:19`, `:210-251`, using `BREAD_VERSION` and `buildBreadInput` from `src/lib/services/bread.ts`).
- **Bread's async flow, end to end:**
  1. The pg_net trigger calls `/start` (`supabase/migrations/20260608120000_jobs_webhook_vault.sql:33-46`).
  2. The bearer token is checked (`index.ts:283-292`).
  3. `prepare` builds the HTTPS callback URL `${EDGE_FUNCTION_URL}/callback?jobId=…` (`index.ts:177-185`, `:238`; `providers.ts:175-208`).
  4. The source is signed with a 3600 s TTL (`index.ts:94-103`).
  5. The claim is one guarded UPDATE `queued → processing` that sets `provider_called_at` (`src/lib/services/photo-job.service.ts:264-279`).
  6. The create call retries a 429 only (`replicate-create.ts:77-108`).
  7. `recordJobPrediction` writes the id once, guarded by IS NULL (`photo-job.service.ts:289-309`). If recording fails, the prediction is cancelled (`start-core.ts:240-253`).
  8. `/callback` checks the svix HMAC (`index.ts:349-387`), answers 409 while there is no id yet (`:415-419`) and cross-checks `payload.id === job.replicate_prediction_id` (`:426-434`).
  9. The output is fetched only from `replicate.delivery` (`replicate-webhook.ts:286-306`), with a 30 s timeout and a 25 MB cap (`index.ts:117-123`).
  10. The result is stored and `markJobSucceeded` runs (`complete.ts:78-106`; `photo-job.service.ts:202-230`). It also deletes the source.
  11. The row UPDATE is the Realtime event (`src/components/hooks/useCloudJob.ts:257-279`).
- **Sunburst's sync flow.** It answers 202 and runs in `EdgeRuntime.waitUntil` (`start-core.ts:161-171`), with a 120 s OpenAI abort (`openai-images.ts:53-58`) and no retry. A sync provider has no `cancel`. It can check `stillClaimed()` (`providers.ts:81`).
- **Everything that assumes one prediction per job:**
  - the `jobs.replicate_prediction_id` column (`20260528120000_create_jobs_table.sql:36`; `src/types.ts:22`);
  - `ProviderStart` and `cancel` (`providers.ts:50`, `:98`);
  - `runPipeline` (`start-core.ts:179`, `:204-214`);
  - `recordJobPrediction`;
  - the `/callback` 409 and cross-check;
  - `firstOutputUrl` (`replicate-webhook.ts:167-175`);
  - `/cancel` (`index.ts:627-654`);
  - the E2E helpers (`tests/e2e/helpers/replicate-stub.ts:58-118`).
- **No pixel work and no image library.** `enhance/deno.json:5-7` lists supabase-js and Sentry only. The 2026-06 chroma research measured 2 s of CPU per request ("`waitUntil` does NOT extend"), 256 MB, and "NOT feasible for full-res" (`context/archive/2026-06-18-bread-chroma-postpass/research.md:62`). `cloud-ai-paths-admin` recorded 150 s of wall clock on the Free plan (`context/archive/2026-11-26-cloud-ai-paths-admin/frame.md:97-107`).
- **Failure mapping.** The error codes form a closed `JobErrorCode` union (`src/types.ts:158-169`). A failure before the claim releases the slot; after the claim the job still counts (`start-core.ts:255-262`).
- **E2E coverage.** Replicate is never called. The north-star spec flips the row to `processing` and posts a self-signed `/callback` (`tests/e2e/north-star-cloud-result.spec.ts:175-184`). **`/start` → Replicate create has no E2E coverage.**

### 2. Database paths, caps and admission

- **`cloud_paths`** (`supabase/migrations/20261127120000_cloud_paths_and_db_caps.sql:74-94`):
  - the id is free text checked by `^[a-z0-9-]{1,32}$`, so `maxim` is valid;
  - one active path at most, and an active path must be enabled;
  - `est_cost_usd numeric(10,4)` per path.
- **`provider`** was added with `check (provider in ('replicate'))` (`20261204120000_provider_seam_marker.sql:57-59`). It was widened to `('replicate','openai')` by drop and re-add (`20261205120000_sunburst_path_and_pilot_bypass.sql:59-61`).
- **RLS and grants.** RLS is on with no policies; `service_role` has SELECT and UPDATE only (`20261127…sql:120-123`). **A path can only be added by migration.**
- **Seeds.**
  - `bread`: enabled, active, $0.0011 (`20261127…sql:113-114`).
  - `sunburst`: disabled, $0.21, 3 a day and 30 a month (`20261205…sql:66-68`).
  - On a fresh `db reset`, Bread is active and Cloud is paused. Production differs: there, Bread was disabled in the panel.
- **`admit_cloud_job`** (`20261205…sql:75-209`) has nothing path-specific:
  - it loads the active, enabled row and returns `no_path` on a mismatch (`:135-138`);
  - it snapshots `est_cost_usd` onto the job (`:186-200`).
- **`read_cloud_usage`** left-joins from `cloud_paths` (`20261204…sql:209-267`), and `update_cloud_path` is generic (`20261203113101…sql:34-95`).
- **The cost model is one flat estimate per path.** Budgets sum estimates, never actual bills. MAXIM's real cost varies with the tile count, so the estimate has to be an upper bound, enforced by a pixel or tile ceiling. Sunburst used the same "highest bound" method (`20261205…sql:12-13`).
- **Retiring Bread.** The row cannot be deleted: `jobs.path_id` references it, and job rows are kept. It can only be disabled, which production already is. The panel can re-enable it; there is no retired state. `jobs.path_id` defaults to `'bread'` and `est_cost_usd` to `0.0011` (`20261127…sql:129-132`), and `tests/jobs.rls.test.ts` relies on those defaults.

### 3. Admin panel (`/admin/cloud`)

- **Files:**
  - `src/pages/admin/cloud.astro`;
  - `src/pages/api/admin/cloud-paths.ts` and `cloud-settings.ts`;
  - `src/lib/services/cloud-admin.handler.ts`;
  - `src/components/admin/CloudAdminPanel.tsx`.
- **The panel is driven by the table.** Paths load `.order("id")` (`cloud-admin.handler.ts:137`), and there is one `PathForm` per row (`CloudAdminPanel.tsx:599-601`). The provider is shown read-only (`:417-419`). The `updateCloudPathSchema` is strict and has no provider or label (`cloud-admin.handler.ts:84-94`). `CloudPathAdmin.provider` and `ActiveCloudPath` are plain strings (`src/types.ts:228-256`).
- **A `maxim` row would appear in the panel with no code change.** Two gaps remain:
  - Nothing stops activating a path whose provider is not in the Edge registry. Every job would then fail before the claim.
  - The error text names "bread" (`cloud-admin.handler.ts:86`).

### 4. Client: mode, parameters, upload, post-processing, timeouts, copy

- **Mode.**
  - `index.astro:45-55` reads the active path once per request (`src/lib/services/cloud-path.service.ts:18-49`, 1.5 s timeout).
  - `cloud-path-mode.ts:11-16` has `GENERATIVE_PROVIDERS = {"openai"}`, and every UI branch hangs off `isGenerativeEditPath`. The file's comment at `:3-9` makes keying on provider, not path id, a rule (final review F4).
  - The submit branch sends Bread params for every non-generative path (`EnhanceWorkspace.tsx:278-285`).
- **Chroma post-pass** runs only when `activeCloudPath?.id === "bread"` (`src/pages/index.astro:60-63`). A `maxim` path gets none, which matches gate 2's `maxim-gamma` arm.
- **Parameters.**
  - Bread: `PARAM_RANGES.cloud` is gamma 1.0–1.5 and strength 0–0.2; Local: gamma 1.0–1.8 and blur 0–2.0 (`src/lib/engines/auto-params.ts:19-27`).
  - `recommendParams` (`auto-params.ts:141-160`) takes stats from `sampleImageLuma` on a downscale of at most 512 px (`auto-params.client.ts:13`, `:27-43`). The workspace computes them once per photo (`EnhanceWorkspace.tsx:153-178`).
  - The LUT is `buildGammaLut` (`src/lib/engines/image-helpers.ts:66-73`). The Local engine applies it after the blur and re-encodes at JPEG q0.92 (`local-engine.ts:44-60`).
  - The server schema caps gamma at 1.5 and strength at 0.2 for every path (`src/lib/services/photo-job.schema.ts:37-38`).
- **Upload.**
  - On a non-generative path, `prepareUpload` redraws only EXIF-oriented JPEGs (`cloud-upload.client.ts:92-103`). Everything else goes byte for byte, EXIF and GPS included.
  - On Sunburst, `prepareSunburstUpload` redraws every photo to an EXIF-free sRGB JPEG of at most 12 MP at q0.95 (`cloud-upload.client.ts:112-114`; `canvas-helpers.ts:94-117`; `redraw-bound.ts:10`). It is tied to Sunburst's aspect and too-small rules (`canvas-helpers.ts:99-102`).
  - The only cloud size limit is 25 MB (`image-helpers.ts:14-17`). **Nothing caps pixels on a non-generative path.**
- **Result.**
  - `loadCloudResult` fetches the signed URL twice: once through `<img>` for the dimensions, once through `fetch` (`cloud-result.client.ts:45-55`).
  - `maybePostprocessCloudResult` turns the result into one processed blob, used by both the slider and Download (`useCloudJob.ts:348-387`; `cloud-result-postprocess.client.ts:101-128`). This is the existing seam for a client-side gamma step.
  - The resolution caption appears below 0.9× the source's pixels (`result-scaling.ts:36`, `:52-62`).
- **Timeouts.**
  - `QUEUED_WATCHDOG_MS = 30_000` and `PROCESSING_WATCHDOG_MS = 300_000` (`useCloudJob.ts:100-101`), the same for every path. A test pins them at 300 s or more (`tests/cloud-timings.test.ts:13-25`).
  - The server reaper abandons jobs after 1 h (`photo-job.service.ts:24`).
  - Lesson `lessons.md:89-94`: size these to the cold-boot ceiling, not to warm latency.
- **Copy.**
  - `/privacy` (`src/pages/privacy.astro:110-111`) is pinned by `tests/privacy-page.test.ts:27-31`. Its processor list has no Replicate entry (`privacy.astro:91-104`).
  - The FAQ's cold-boot answer, "the next ones finish in seconds" (`src/lib/enhance-strings.ts:78`), and the slow-start hint (`:170`) are wrong for a tiled MAXIM job.
  - The strength label and tooltip (`:214`, `:225-226`) and the "Provisional" note (`:210`) are Bread's.

### 5. The spike's recipe (what was rated)

- **Model and input.** `google-research/maxim` version `494ca4d5…af9f9`, the only version, from 2022-04-23. Input `{"model":"Image Denoising","image":<url>}` (`scripts/spikes/maxim-denoise.py:41-42`, `:159`; `context/archive/2026-12-13-maxim-denoise-spike/research.md:22`). The predictor ignores ICC and EXIF orientation and pads to multiples of 64 (`research.md:25`). Replicate's Cloudflare rejected urllib's default User-Agent (`research.md:40-45`).
- **Tiles.**
  - 1024 × 1024 at a step of 960. The last tile sits flush to the frame edge (`maxim-denoise.py:231-237`).
  - Stitching uses a separable 64 px linear ramp, `Σ tile·w / Σ w`, rounded and clipped (`:260-271`).
  - Sides of 1024 px or less are not handled (`:235-236`).
  - Tiles were sent as PNG; JPEG input was never tested.
- **Memory.** One call on a 9.8 MP frame ran out of memory after 27.5 s, still billed, while "trying to allocate 1258291200 bytes" (`research.md:128-130`). A 1024 × 1024 tile (1.05 MP) fits. **Nothing between 1.05 and 9.8 MP was tried.**
- **Time and cost.**
  - Each tile took a median 24.2 s of processing (max 65.4 s) and a median 26.6 s of wall time. A cold start took up to 285.7 s (`research.md:134-135`).
  - $0.0056 per tile, $0.068–0.188 per photo (`:136`).
  - Run one after another, one photo's tiles took 5.5–15.4 min (delegate's count from the ledger).
  - Cost is `predict_time × $0.000225/s` (`context/archive/2026-09-13-bread-unit-cost-verification/change.md:43-45`, `:80-83`).
- **Gamma.**
  - After stitching, at full resolution, `round(255·(v/255)^(1/γ))` per channel (`maxim-denoise.py:447-449`).
  - γ is the app's Local Auto: `recommendParams(stats,"local")`, range 1.0–1.8, on stats from `sampleImageLuma` (`scripts/s19/local-arms.ts:163-165`, `:571-572`).
  - Per photo, γ ran from 1.000 to 1.800. Four of the eight tuning photos are above 1.5: S17-01, S17-05, S17-07 and S17-21.
- **What gate 2 showed.** The full-frame `maxim-gamma` result, downscaled with Lanczos to Bread's output size (`scripts/spikes/maxim-bread-blind.py:136-138`, `:160`).

## Code References

- `supabase/functions/enhance/providers.ts:19` — `BREAD_VERSION` and `buildBreadInput` imported into the `replicate` provider.
- `supabase/functions/enhance/providers.ts:49-51`, `:84-99` — `ProviderStart` and `CloudProvider`.
- `supabase/functions/enhance/providers.ts:426-442` — the `PROVIDERS` registry and `resolveProvider`.
- `supabase/functions/enhance/start-core.ts:152-172`, `:176-264` — provider dispatch (sync in `waitUntil`, async awaited) and `runPipeline`.
- `supabase/functions/enhance/index.ts:349-527` — `/callback`, with the single-id 409 and cross-check at `:415-434`.
- `supabase/functions/enhance/index.ts:627-654` — `/cancel` of one prediction.
- `src/lib/services/photo-job.service.ts:264-279`, `:289-309` — the claim and the one-shot `recordJobPrediction`.
- `supabase/migrations/20261205120000_sunburst_path_and_pilot_bypass.sql:59-61` — the provider CHECK `('replicate','openai')`.
- `supabase/migrations/20261205120000_sunburst_path_and_pilot_bypass.sql:75-209` — `admit_cloud_job`, generic over paths.
- `supabase/migrations/20261127120000_cloud_paths_and_db_caps.sql:74-132` — the `cloud_paths` schema, seeds, grants, and the `jobs.path_id` and `est_cost_usd` defaults.
- `src/lib/services/cloud-admin.handler.ts:84-94`, `:137` — the admin schema and the loader.
- `src/components/admin/CloudAdminPanel.tsx:417-419`, `:599-601` — provider shown read-only, one form per row.
- `src/lib/cloud-path-mode.ts:3-16` — the generative-or-not mode, keyed by provider (rule F4).
- `src/pages/index.astro:45-63` — the active path read and the chroma gate on `id === "bread"`.
- `src/components/EnhanceWorkspace.tsx:131-134`, `:278-285` — the mode flags and the submit branch.
- `src/lib/engines/auto-params.ts:19-27`, `:141-160` — parameter ranges and `recommendParams`.
- `src/lib/engines/image-helpers.ts:66-73` — `buildGammaLut`.
- `src/lib/services/photo-job.schema.ts:37-38` — the gamma ≤ 1.5 and strength ≤ 0.2 caps.
- `src/lib/services/cloud-upload.client.ts:92-114` — `prepareUpload` and `prepareSunburstUpload`.
- `src/lib/services/cloud-result-postprocess.client.ts:101-128` — the post-processing seam.
- `src/components/hooks/useCloudJob.ts:100-103`, `:348-387` — the watchdogs and post-processing wiring.
- `src/pages/privacy.astro:110-111` and `tests/privacy-page.test.ts:27-31` — the notice that Replicate is switched off, and its pin.
- `scripts/spikes/maxim-denoise.py:231-271`, `:447-449` — tiling, blending and the gamma LUT.

## Architecture Insights

- **"Provider" means a backend and its model behaviour, not a vendor.** Both sides key on `cloud_paths.provider`:
  - the server registry (`providers.ts:426-429`);
  - the client mode (`cloud-path-mode.ts`, rule F4).

  A MAXIM path therefore needs its own provider value, for example `replicate-maxim`, even though the vendor is still Replicate. Branching on `path_id` inside `replicateProvider` would break F4 on the client.

- **The seam has two shapes, and MAXIM's fit depends on its size.**
  - **Async** means one prediction, completed by `/callback`. That fits if one MAXIM call holds the whole input.
  - **Sync** means the work runs in `waitUntil`, which has 150 s of wall clock on Free.

  One tile, cold, already took 285.7 s, and a full frame needs 12–35 tiles. So full-frame tiling fits neither shape as it stands. It needs either:
  - a multi-prediction async design: a per-tile table with RLS, a callback per tile, atomic "last tile done", N-way cancel, and a stitch outside Deno; or
  - an orchestrator outside the Edge Function.

- **Pixel work lives in the browser.** This is the established pattern: the chroma post-pass, the Local engine, and the Sunburst redraw. The browser can already apply the gamma LUT through the post-processing seam. Stitching N tile outputs in the browser is possible but new: N downloads plus Canvas compositing at full resolution.
- **Admission and the panel need no new code, only data.** The path, its estimate and its caps are rows. The cost guard is an estimate snapshotted at admission, so a MAXIM estimate needs a pixel or tile ceiling that the server enforces.

**The design choices the plan has to settle (owner's decisions):**

1. **Output size.** Gate 2 rated the full frame, downscaled to Bread's size.
   - (a) Full-frame tiling, as rated: the orchestration cost above, $0.07–0.19 and minutes per photo, and the full-size S17-05 sky loss still unresolved.
   - (b) Downscale to about 1536 px before MAXIM: possibly one prediction per job, which fits the async seam with little change. This changes the rated recipe, because downscaling first changes the noise MAXIM sees. Treat it as an ablation of gate 2's recipe (lesson `lessons.md:166-171`). It needs one spike call for the memory fit and a check against the rated output.
2. **Where the gamma runs.** In the client, after download: exact parity with the gate, free re-tuning, and no change to the gamma ≤ 1.5 schema. Or on the server, which needs a codec and a wider schema.
3. **Upload preparation.** An EXIF-free redraw, which serves privacy now that Replicate gets photos again, and a pixel cap that bounds the cost estimate.
4. **Bread's fate.** Disabled with its code dormant, or removed. This also decides which path a fresh local stack and the E2E baseline treat as active.
5. **Privacy and legal.** A Replicate DPA and transfer basis, then new `/privacy` wording and an updated test. This is outside the code.

## Historical Context (from prior changes)

- `context/archive/2026-12-03-cloud-ai-provider-seam/plan-brief.md:25`, `:35-37`, `:66-76` — how a provider is chosen and counted, and the async and sync shapes.
- `context/archive/2026-12-04-gpt-image-26-sunburst-delivery/plan.md:19`, `:136` and `plan-brief.md:28-37` — the precedent for adding a provider: widen the CHECK, insert the path by migration, add a registry entry, an EXIF-free redraw, the estimate as the highest bound, chroma only on Bread.
- `context/archive/2026-11-26-cloud-ai-paths-admin/frame.md:97-107` — Edge limits: 150 s wall clock on Free, 2 s of CPU, pg_net's 2000 ms. Also `plan-brief.md:26`, `:60`: estimates are snapshotted and never reconciled.
- `context/archive/2026-06-18-bread-chroma-postpass/research.md:29`, `:62` — full-resolution pixel work is not feasible in the Edge Function, so it runs in the browser, capped at 12 MP.
- `context/archive/2026-09-20-cloud-result-resolution-gap/plan-brief.md:36-40` — Bread's 1536 px output and the resolution caption. Delivering a larger result was parked until a model was chosen (`context/foundation/roadmap.md:382`).
- `context/archive/2026-09-13-bread-unit-cost-verification/change.md:43-45`, `:80-91` — the cost method. Whether cold boots are billed is unconfirmed.
- `context/archive/2026-11-03-cloud-classical-denoise/change.md:129-134` — S-20 put hosting after a quality result and asked for full-resolution wall time against a guardrail of p95 ≤ 30 s.
- `context/archive/2026-12-13-maxim-denoise-spike/research.md` — the spike and both gates:
  - gate 1 FAILed at full size against `control-full`, with the S17-05 sky loss;
  - gate 2 PASSed at Bread's size against Bread, with the exposure confound.

## Related Research

- `context/archive/2026-12-13-maxim-denoise-spike/research.md` — MAXIM crop and full-frame spikes, and both blind gates.
- `context/archive/2026-12-03-cloud-ai-provider-seam/research.md` — the research behind the provider seam.
- `context/archive/2026-12-04-gpt-image-26-sunburst-delivery/research.md` — the research behind adding the second provider.
- `context/archive/2026-06-18-bread-chroma-postpass/research.md` — the capacity table for pixel work across runtimes.

## Open Questions

- **Does one MAXIM call hold a frame of Bread's size?**
  - 1536 × 1024 (1.57 MP) or 1152 × 1536 / 1536 × 1152 (1.77 MP), on Replicate's T4, and at what wall time, cold and warm.
  - Known: 1.05 MP fits and 9.8 MP runs out of memory. Nothing in between was tried.
  - This decides whether option 1(b) fits the existing async seam. It is external and paid, about $0.01 a call, so it goes to `/rune-spike maxim-cloud-path` and needs the owner's spend approval.
- **The weights licence and provenance.**
  - The licence of the SIDD checkpoint was never checked, nor whether the 2022 Cog image matches GitHub main (`context/archive/2026-12-13-maxim-denoise-spike/research.md:26`, `:200`).
  - External, so it goes to `/rune-spike maxim-cloud-path`. It is free: a documentation read.
- **Parallelism on Replicate** (only for option 1(a)):
  - how many predictions of one model run at once;
  - cold boot per extra instance;
  - whether cold boots are billed.

  External, paid, and only needed if full-frame tiling is chosen.

- **Exposure confound.** Nobody has compared Local gamma alone against Bread. Gate 2 does not show that MAXIM's denoise is what beats Bread (`context/archive/2026-12-13-maxim-denoise-spike/research.md:278`). Whether a control arm is needed before release is the owner's call.
- **Replicate DPA and transfer basis.** These have to be settled before `/privacy` can name Replicate as an active processor (`src/pages/privacy.astro:110-111`; `tests/privacy-page.test.ts:27`). This is a legal and business question, not a code one.
- **JPEG input.** The spike sent PNG tiles only. The app uploads JPEG. Whether MAXIM's output changes with JPEG input is untested.

## Follow-up Research 2026-12-15T21:25:27+01:00: does Replicate offer a DPA, and on what basis can photos go to the US?

- last_updated: 2026-12-15
- last_updated_by: Claude (Opus 5.5)
- last_updated_note: "Added follow-up research on Replicate's DPA and transfer basis (owner's request)"

The owner asked for this check. It is needed because of the owner's 2026-12-06 decision, `context/archive/2026-12-06-sunburst-beta-privacy/change.md:20`: "Bread stays off until a Replicate DPA exists". Everything below was read on 2026-12-15, through Exa's fetch and search tools. The fields looked for were: a DPA (link, how it is entered into, whether it includes SCCs), a DPF record for Replicate, and whether Cloudflare's DPF or DPA covers Replicate.

**Who Replicate is now.**

- **Owned by Cloudflare since 2025-12-01.** "as of today Replicate is officially part of Cloudflare" (https://blog.cloudflare.com/why-replicate-joining-cloudflare/, dated 2025-12-01). Cloudflare's 10-K confirms it: "On December 1, 2025, the Company acquired all of the outstanding shares of Replicate" (https://www.sec.gov/Archives/edgar/data/1477333/000147733326000016/R21.htm).
- **The contracting party is still Replicate, under its own terms.** The Terms "are a legally binding agreement between Replicate, LLC … and you" (https://replicate.com/terms, "Last Update: April 1, 2026").

**DPA.**

- **The self-serve terms contain no DPA.**
  - Section 12.1 of the Terms names the whole agreement as "These Terms, including the Privacy Policy, Community Guidelines, Acceptable Use Policy, and the Additional Terms". It does not mention a DPA (https://replicate.com/terms).
  - The privacy policy (https://replicate.com/privacy, "Last Updated: April 1, 2026") never mentions a DPA, GDPR, SCCs or the DPF. It says only that "Replicate is designated as a 'processor' or 'service provider' when processing customer personal information", and that sentence sits under "U.S. State-Specific Notice".
  - `https://replicate.com/dpa` and `https://replicate.com/security` returned "not found" (`CRAWL_NOT_FOUND`).
- **DPAs are mentioned only for Enterprise.** "We're built for enterprise security, privacy, and compliance. … Stay compliant with data processing agreements." (https://replicate.com/enterprise). Nothing says that a DPA is available outside an Enterprise contract, or how one is concluded.
- **There is a list of subprocessors.** It names 17, all located in "United States", among them AWS, GCP, CoreWeave, Fly.io, Cloudflare and Sentry (https://replicate.com/docs/topics/site-policy/subprocessors).
- **Two independent trackers say the same.** Neither is a primary source; they are context only.
  - "Replicate | API | ❓ No public DPA found as of Oct 14, 2026" (https://www.aipolicydesk.com/blog/ai-vendor-dpa-tracker-2026).
  - "Data processing addendum 0/12" (https://thirdpartyindex.com/vendors/replicate, checked 2026-12-14).
- **Some Replicate customers say they use SCCs.** For example: "Replicate, Inc. … Transfer mechanism: Standard Contractual Clauses (SCCs)" (https://endless.app/legal/subprocessors), and "Raycast … Transfer Mechanism(s): SCCs and UK Addendum" (as quoted by thirdpartyindex). That suggests individually negotiated DPAs. It does not show that one is available on a self-serve account.

**Transfer basis (DPF).**

- **Cloudflare's DPF certification does not extend to Replicate.** Cloudflare, Inc.'s record says "No other covered entities". It is "Active" under the EU-U.S. DPF, the UK Extension and the Swiss-U.S. DPF, with the next certification due on 09/15/2027 (https://www.dataprivacyframework.gov/participant/5666/).
- **No DPF record for Replicate was found.** A search for "Replicate LLC" / "Replicate, Inc." against dataprivacyframework.gov returned no record. This is not conclusive: the list's search box (https://www.dataprivacyframework.gov/list) runs in the browser and could not be queried directly, so a check by hand is still open.
- **Cloudflare's DPA does not obviously cover Replicate.** Cloudflare's DPA (v6.4, 2026-04-03) "forms part of the Main Agreement" for "Services" offered by Cloudflare. Replicate's Terms are a separate agreement with Replicate, LLC. Cloudflare's subprocessor list for its own services (last updated 2025-10-01) does not name Replicate (https://www.cloudflare.com/gdpr/subprocessors/cloudflare-services/). Nothing read says Cloudflare's DPA reaches Replicate's API.

**What this settles:** On today's self-serve terms, Replicate has no data processing agreement under GDPR Art. 28, no SCCs and no DPF certification. The owner's 2026-12-06 condition is therefore not met. The only route the public pages show is a DPA concluded with Replicate directly, through its Enterprise or legal contact, that includes SCCs (Module 2, controller to processor). Whether Replicate will sign one for an account this small is unknown.

**Not yet checked:**

- whether Replicate will sign a DPA with SCCs outside an Enterprise contract (only Replicate can answer: legal@replicate.com, privacy@replicate.com);
- a check by hand of the DPF list for "Replicate";
- how long Replicate keeps inputs and outputs (its Terms and privacy policy give no period for API predictions);
- whether MAXIM could run on Cloudflare's own inference (Workers AI), which Cloudflare's DPA and DPF certification do cover. MAXIM's availability there was not checked.

**2026-12-15, the owner's inquiry.** The owner sent the DPA questions to legal@replicate.com, with privacy@replicate.com in copy. An automatic reply came back from "the office of Cloudflare's DPO". It points to the Cloudflare privacy policy, the Cloudflare DPA (https://www.cloudflare.com/cloudflare-customer-dpa/) and the sub-processor list, and answers none of the questions. So Replicate's privacy mailbox is handled by Cloudflare's DPO office.

Cloudflare's DPA (v6.4, read 2026-12-15) applies to "the Services provided by Cloudflare" under an "Enterprise Subscription Agreement, Self-Serve Subscription Agreement or other written or electronic agreement". Its definition of "Services" is "solutions offered, marketed or sold by Cloudflare or its authorized partners". Replicate's own Terms are a separate agreement with Replicate, LLC, and the part of the DPA that was read (the first 12 000 characters) does not mention Replicate. Whether the DPA covers Replicate's API therefore remains open, and the question is still with legal@replicate.com.

## Spike: do the MAXIM SIDD weights that Replicate serves carry a licence that permits commercial use in a public service? (2026-12-15, 23:16)

Free. It ran from this machine against GitHub, the Google Cloud Storage bucket the README links for the checkpoints, Replicate's model API (with the owner's API token; its value is not recorded) and the SIDD dataset page.

**What the previous source said.** `context/archive/2026-12-13-maxim-denoise-spike/research.md:26`: "**Code licence** — "Apache License, Version 2.0" (https://raw.githubusercontent.com/google-research/maxim/main/LICENSE, read 2026-12-13). The licence of the weights was not checked." (2026-12-13). The same gap is repeated at `:89`, `:200`, `:236` and `:283`, and in this change's Open Questions (`research.md:247-249`). This spike answers the weights half and leaves the earlier code-licence finding unchanged.

**Documentary half.**

- **Replicate names Apache 2.0 as the model's licence.** The model's API record has `"license_url": "https://github.com/google-research/maxim/blob/main/LICENSE"`, `"github_url": "https://github.com/google-research/maxim"`, `"is_official": false`, and latest version `494ca4d5…af9f9`, created `2022-04-23T08:38:19Z` with `cog_version` `0.2.0` (https://api.replicate.com/v1/models/google-research/maxim, read 2026-12-15).
- **Replicate's Terms make that licence the one the customer must follow.** "You must review and agree to comply with such Third-Party Terms, including the applicable Model licenses referenced on the Model page on Replicate as well as any applicable Additional Terms." (https://replicate.com/terms, read 2026-12-15).
- **The repository's licence is Apache 2.0.** `LICENSE` opens "Apache License / Version 2.0, January 2004" (https://raw.githubusercontent.com/google-research/maxim/main/LICENSE, read 2026-12-15). `setup.py` declares `license='Apache 2.0'` (https://raw.githubusercontent.com/google-research/maxim/main/setup.py, read 2026-12-15).
- **The README offers the weights without stating a separate licence.** "We provide the pre-trained models and visual results. Please contact us if you have any questions or requests." The Denoising SIDD row links its `ckpt` to `https://console.cloud.google.com/storage/browser/gresearch/maxim/ckpt/Denoising/SIDD/` (https://raw.githubusercontent.com/google-research/maxim/main/README.md, read 2026-12-15). The README has no "license" section and no other licence wording. **The documentation does not say in so many words that Apache 2.0 covers the checkpoints.** It says nothing that restricts them either.
- **The checkpoint Replicate's predictor loads is the SIDD one.** `"Image Denoising": get_params("checkpoints/denoising-SIDD/checkpoint.npz")` (https://raw.githubusercontent.com/google-research/maxim/main/maxim/predict.py, read 2026-12-15). The `cog.yaml` there sets `predict: "maxim/predict.py:Predictor"`.
- **The training data is MIT-licensed.** "The dataset and the associated code repositories are under the MIT License." (https://abdokamel.github.io/sidd/, read 2026-12-15; the York University mirror https://www.eecs.yorku.ca/~kamel/sidd/ serves the same page).

**Empirical half.** The experiment looks for any licence file, licence field or notice, in the places that ship the weights, that would contradict "Apache 2.0, nothing more restrictive".

```
gh api repos/google-research/maxim/license --jq '{spdx: .license.spdx_id, path: .path, sha: .sha}'
gh api repos/google-research/maxim --jq '{license: .license.spdx_id, pushed_at, default_branch, archived}'
gh api 'repos/google-research/maxim/git/trees/main?recursive=1' --jq '.tree[] | select(.type=="blob") | .path'
curl -s 'https://storage.googleapis.com/storage/v1/b/gresearch/o?prefix=maxim/&delimiter=/'
curl -s 'https://storage.googleapis.com/storage/v1/b/gresearch/o?prefix=maxim/ckpt/'
curl -s -r -1600000 -o npz-tail.bin https://storage.googleapis.com/gresearch/maxim/ckpt/Denoising/SIDD/checkpoint.npz
# then a short Python reader walked the zip central directory in npz-tail.bin and listed every entry name
```

- **GitHub detects one licence, Apache-2.0, in one file.** `{"path":"LICENSE","sha":"7a4a3ea2…","spdx":"Apache-2.0"}`. The repository is `"archived": true`, last pushed `2023-06-09T18:15:50Z`, so its licence text can no longer change.
- **The repository holds 13 non-image files and only one `LICENSE`.** The files are `CONTRIBUTING.md`, `LICENSE`, `README.md`, `cog.yaml`, `colab_inference_demo.ipynb`, `setup.py`, `requirements.txt` and six files under `maxim/`. None of them is a separate licence or notice for the weights.
- **The bucket holds no licence file.** `maxim/` has no objects of its own, only the prefixes `maxim/ckpt/`, `maxim/datasets/` and `maxim/results/`. `maxim/ckpt/` holds 12 objects, all `.npz`. The SIDD checkpoint is `maxim/ckpt/Denoising/SIDD/checkpoint.npz`: 270 178 074 bytes, updated `2022-03-30T06:02:59Z`, md5 `vZZ8ODac6cZo0Lv3lM8u+Q==`, no custom metadata.
- **The checkpoint archive carries no licence inside.** A range request returned HTTP 206 for its last 1 600 000 bytes. Its central directory lists 8 264 entries, every one an `.npy` array. No entry name contains "licen", "readme", "meta" or "copyright".

**Not yet checked:**

- whether the checkpoint inside Replicate's 2022 Cog image is byte-identical to the bucket's (270 178 074 bytes, md5 above). That needs the image pulled from Replicate's registry, which this spike did not do;
- a legal reading of whether Apache 2.0, attached to the repository, covers weights that the README links from a separate bucket. No source says it does not, and Replicate's own model page names Apache 2.0 as the licence;
- Google's answer to "Please contact us", which was not asked.

**What this settles:** No source states a licence for the SIDD weights other than Apache 2.0, and no source restricts them. The licence that Replicate's model page names, and that its Terms bind the customer to, is Apache 2.0, which permits commercial use. The SIDD training data is MIT. The weights licence is therefore not a blocker for the MAXIM path. The legal reading above stays open but is not a reason to stop.

## Spike: does one MAXIM "Image Denoising" call on Replicate hold a 1536 × 1152 frame (1.77 MP) without running out of memory, and how long does it take? (2026-12-15, 23:27)

Paid, with the owner's consent on 2026-12-15: at most 2 calls, a cap of $0.20, on the licensed tuning photo S17-04 only. It ran from this machine against Replicate's `google-research/maxim` version `494ca4d5…af9f9`, with the owner's API token (its value is not recorded). The input was S-20's decoded S17-04 (4032 × 3024, verified against its record's hash), resized with Lanczos to 1536 × 1152 and sent as PNG. That is the largest frame of Bread's size: a 4:3 photo with a 1536 px long side. 1152 is a multiple of 64, so the predictor pads nothing.

**What the previous source said.** `context/archive/2026-12-13-maxim-denoise-spike/research.md:127-128`: "**A whole frame does not fit on the T4.** One call on the whole S17-03 frame (3840 × 2560, 9.8 MP) failed after 27.5 s of processing: `RESOURCE_EXHAUSTED: Out of memory while trying to allocate 1258291200 bytes`." (2026-12-13). That spike ran its 1024 × 1024 tiles (1.05 MP) successfully. This change's Open Questions say: "Known: 1.05 MP fits and 9.8 MP runs out of memory. Nothing in between was tried." (`research.md:243-246`, 2026-12-15).

**Documentary half.**

- **The hardware is a T4 with 16 GB.** "This model runs on Nvidia T4 GPU hardware. Predictions typically complete within 27 seconds. The predict time for this model varies significantly based on the inputs." and "This model costs approximately $0.0059 to run on Replicate, or 169 runs per $1, but this varies depending on your inputs." (https://replicate.com/google-research/maxim, read 2026-12-15). On 2026-12-13 the same page said "$0.062" and "within 5 minutes" (`context/archive/2026-12-13-maxim-denoise-spike/research.md:21`), so these figures move with recent runs.
- **The price.** "Nvidia T4 GPU gpu-t4 $ 0.000225 /sec … GPU RAM 16GB RAM 16GB" (https://replicate.com/pricing, read 2026-12-15).
- **There is no documented input-size limit.** Neither the model page nor the repository's README (https://raw.githubusercontent.com/google-research/maxim/main/README.md, read 2026-12-15) states a maximum input size or the memory a given size needs. Only an experiment can answer this.

**Empirical half.**

```
set -a; . ~/.config/lumina-s19.env; set +a
python3 -u <scratchpad>/spikeB/one_call_1536.py
# reuses predict_one from scripts/spikes/maxim-denoise.py, with its own ledger
# test-photos/private/maxim-cloud-path-spike/ledger.jsonl and CAP_USD = 0.20;
# each call reserves 420 s × $0.000225/s = $0.0945 before any network access;
# call 2 runs only if call 1 succeeded, with the same input, to time a warm instance
```

- **Input.** `test-photos/private/maxim-cloud-path-spike/inputs/S17-04-1536x1152.png`, 1536 × 1152, sha256 `5a6bf87e…1fd0070`. It is gitignored.
- **Call 1 (cold): succeeded, no OOM.**
  - Prediction `f95kyca9kxrg80d2ff4a7rcy5c`.
  - `predict_time` 69.09 s and `total_time` 460.10 s. So 391 s passed before processing began; the API does not split boot from queue.
  - 464.5 s wall from upload to result, and $0.015546.
- **Call 2 (warm, same input): succeeded.**
  - Prediction `17e4xrtz4hrgc0d2ff7vdz976c`.
  - `predict_time` 27.60 s, `total_time` 83.27 s, 88.1 s wall, and $0.006211.
- **Output.**
  - Both outputs are 1536 × 1152 RGB, the same size as the input.
  - Both are pixel-identical to each other, so a repeat of the same input gives the same result.
  - Mean |output − input| is 2.206 on 0–255. Mean value is 54.18 in and 53.86 out, so the result is a denoise, not a blank or a shifted frame.
  - The outputs are gitignored, under `test-photos/private/maxim-cloud-path-spike/one-call-S17-04-1536x1152-{1,2}/`.
- **Spend.** $0.021757 of the $0.20 cap, two calls. The cost is `predict_time × $0.000225/s`, as in the earlier spike.
- **Compared with the earlier spike.**
  - The warm call took 27.6 s of processing at 1.77 MP. The earlier 1024 tiles (1.05 MP) took a median of 24.2 s each (`context/archive/2026-12-13-maxim-denoise-spike/research.md:134`).
  - The earlier spike's longest cold start was 285.7 s. This one's 391 s before processing is longer.
- **Compared with the app's watchdog.** The cold call's `total_time` of 460 s exceeds `PROCESSING_WATCHDOG_MS = 300_000` (`src/components/hooks/useCloudJob.ts:101`). That watchdog is armed when the job first reports `processing` (`:205-208`), and that happens before Replicate boots.

**Not yet checked:**

- **1536 × 1024** (3:2, 1.57 MP). It has fewer pixels than the frame that fit, but it is a different input shape, and the cold call's 69 s, against 27.6 s warm, suggests per-shape start-up work. This is an inference, not measured.
- **The memory ceiling** between 1.77 MP and 9.8 MP, and therefore the headroom above Bread's size.
- **Whether time before processing is billed.** The ledger counts only `predict_time`, following the pricing page's "you only pay for the time it takes to process your request". The Replicate dashboard was not checked for these two predictions.
- **JPEG input.** The app uploads JPEG; this spike sent PNG.
- **Whether downscaling before MAXIM rates as well as gate 2's recipe.** Gate 2's recipe was full-frame tiles, downscaled afterwards. That is a quality question for the owner, not answered here.

**What this settles:** One MAXIM call holds a 1536 × 1152 frame on Replicate's T4, at about 28 s of processing warm and about $0.006–0.016 per call. So design option 1(b), a downscale to Bread's size and one prediction per job, fits the existing async seam on memory. The cold path, 460 s end to end, is longer than the app's current 300 s processing watchdog.
