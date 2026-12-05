---
date: 2026-12-04T20:58:47+01:00
researcher: Claude (Opus 5.5) for Piotr-Miller
git_commit: 005abf1ad8412a56e12b3fe09ba0898874d1ce8a
branch: master
repository: lumina-clean-ai
topic: "Deliver GPT-Image-2.6 Sunburst as an opt-in Cloud AI beta path — what the code, the study and the seam require"
tags: [research, codebase, edge-function, provider-seam, cloud-paths, admission, enhance-ui, gpt-image-26]
status: complete
last_updated: 2026-12-04
last_updated_by: Claude (Opus 5.5)
last_updated_note: "Added follow-up research checking the proposed answers to Open Questions 1–8 and the pause rule"
---

# Research: Deliver GPT-Image-2.6 Sunburst as an opt-in Cloud AI beta path

**Date**: 2026-12-04T20:58:47+01:00
**Researcher**: Claude (Opus 5.5) for Piotr-Miller
**Git Commit**: 005abf1ad8412a56e12b3fe09ba0898874d1ce8a
**Branch**: master
**Repository**: lumina-clean-ai

## Research Question

What does delivering GPT-Image-2.6 Sunburst as a second Cloud AI path require, given the owner decisions of 2026-12-04 in [`change.md`](change.md)? The admin picks the active path, the user opts in per photo, the study's recipe is used with one attempt per job, the altered-content copy is shown, and the estimate is $0.21 with caps of 3/day and 30/month. Where does each part land in the Edge Function, the database and admin layer, and the enhance UI? What did the study and the provider seam leave open?

Scope: implementation-ready map with `file:line` references. Lessons ledger: 2 of 41 entries apply to `research` (_fixture that fails to reproduce…_, _count what an author would fix…_). Only the second shapes this report: see the pilot review in Open Questions.

## Summary

The seam did its job. A `sync` provider is already a first-class shape: `/start` answers 202 and runs sign → claim → call → complete inside `EdgeRuntime.waitUntil`. The claim sets `provider_called_at`, so a failure after the claim counts against the cap. `completeJobWithResult` stores `result.<attemptId>.png`, and the row UPDATE is the Realtime push. The admin panel already lists and activates any number of paths. The work that remains falls into five groups:

1. **Edge provider.** Add an `openai` entry to `PROVIDERS`, with the key checked in `prepare()` so a missing key frees the slot. Fetch the source bytes: the provider receives only a signed URL. Port the size rule, including Python's round-half-to-even. Build the multipart request. Set an explicit timeout below the 150 s wall clock: production is on the Free plan, and the study's 900 s timeout does not fit. Cap the decoded base64 length. Map `moderation_blocked` and 429 to error codes.
2. **Database.** One migration widens `cloud_paths.provider` to include `'openai'`. It also seeds `sunburst` disabled and inactive, at `est_cost_usd 0.2100` with caps 3/30. No change to `admit_cloud_job`.
3. **Enhance UI.** The page cannot see the active path today. Pass it as a server-side prop from `index.astro`, the same pattern as `chromaEnabled`. For a Sunburst job:
   - Show the "Cloud AI · Generative edit" label without renaming the frozen "Cloud AI" button.
   - Gate all three submit paths behind a per-photo consent.
   - Hide the Bread parameter panel and send no gamma or strength.
   - Show the altered-content warning beside Download.
   - Add a `moderation_blocked` message.
4. **Secrets, observability and operations.** Add an `OPENAI_API_KEY` Edge secret and an `sk-…` pattern in **both** Sentry scrub copies. Extend the live smoke for the hosted `waitUntil` pilot, and decide whether the OpenAI account gets a spend ceiling.
5. **Differences from the study, each needing a decision.**
   - **Input preparation.** The study stripped EXIF and re-encoded to sRGB JPEG q95 4:4:4. Production uploads the user's file byte-for-byte, EXIF and GPS included, unless it is orientation-tagged.
   - **Chroma post-pass.** It runs client-side on every Cloud result, whatever the provider.
   - **Cancel.** It cannot stop a billed sync call.
   - **Consent race.** With `p_path_id = null`, the admin can switch the active path between page load and admission, and a photo can reach Sunburst without its owner's consent.

## Detailed Findings

### 1. Edge Function: where Sunburst plugs in

**Provider interface** (`supabase/functions/enhance/providers.ts:44-59`):

- `id` must equal `cloud_paths.provider`, and `mode` is `"async" | "sync"`.
- `prepare(job, deps)` is optional and runs before the claim, so a failure there frees the slot.
- `start(job, deps & {sourceUrl}, prepared)` is the billable call.
- `cancel` is optional.
- A sync `start` returns `{kind:"sync", bytes: Uint8Array, contentType}` (`providers.ts:25-27`).
- Throwing `ProviderStartError(msg, errorCode)` (`providers.ts:65-73`) sets `jobs.error_code`. Anything else thrown becomes `start_failed`.
- The registry is `PROVIDERS` (`providers.ts:184-186`), resolved by `resolveProvider` (`:194-199`). The header already names this change as the next `sync` provider (`providers.ts:14-16`).

**`/start` for a sync provider** (`supabase/functions/enhance/start-core.ts:313-437`, wired in `index.ts:249-309`):

1. A 1500 ms bounded job read with a join to `cloud_paths!inner(provider)` (`start-core.ts:234, 255, 447-467`).
2. `deps.waitUntil(runPipeline(...))`, then 202 (`start-core.ts:346-356`). `waitUntil` is `EdgeRuntime.waitUntil`, found on `globalThis`. If it is missing, the code only warns and sends a Sentry warning (`index.ts:205-218`).
3. `runPipeline` runs `prepare` → `signSource` (`:367-368`) → `claim` (`claimJobForProcessing`, `src/lib/services/photo-job.service.ts:245-262`, which sets `processing` and `provider_called_at` in one guarded UPDATE) → `provider.start` (`:378`) → `deps.complete(...)` (`:393-406`).
4. Errors (`start-core.ts:407-436`) go to Sentry. The row is failed from `queued` or from `processing`, and `markJobFailed` deletes the source only when the row actually flips (`photo-job.service.ts:302-327`). A failure before the claim frees the slot; one after the claim counts. Fake-provider tests already cover this (`start-core.test.ts:249-307`).

**Completion is reusable as is.** `completeJobWithResult` (`complete.ts:72-99`) writes `${user_id}/${job.id}/result.${attemptId}.${ext}` to `photos` with `upsert:false` (`complete.ts:54-56`, `index.ts:232-235`). `image/png` maps to `png` (`src/lib/services/replicate-webhook.ts:220-238`). The bucket accepts PNG up to 25,000,000 bytes (`supabase/migrations/20260528120100_create_photos_storage.sql:22-29`). The study's PNGs were 3.9–6.4 MB. `markJobSucceeded` is guarded on `processing` and deletes the source (`photo-job.service.ts:186-211`).

**What the provider must add:**

| Gap              | Where                                                                                  | Note                                                                                                                                                                                                                                                                                                                                                          |
| ---------------- | -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Source bytes     | `ProviderStartDeps` (`providers.ts:30-42`) carries `sourceUrl` only                    | OpenAI edits takes a multipart file. Either `deps.fetch(sourceUrl)`, a public https URL on hosted (`index.ts:188-199`), or a new `readSource()` dependency from storage. Locally the tunnel URL may not be reachable from the function.                                                                                                                       |
| Output size      | none                                                                                   | Port `request_size` (study §2 below), including round-half-to-even. Needs the source dimensions: parse them from the JPEG/PNG header, which is cheap, rather than decode the image.                                                                                                                                                                           |
| Timeout          | only `REPLICATE_CALL_TIMEOUT_MS = 30_000` (`providers.ts:76`)                          | No constant anywhere encodes the 150 s wall clock. Use an `AbortSignal.timeout` well under 150 s. If the isolate is killed mid-call, the row stays `processing` and counted until the client watchdog (300 s, `src/components/hooks/useCloudJob.ts:100`) or `/reap` ends it (seam `plan.md:52`).                                                              |
| Decoded size cap | none on the sync path                                                                  | `readBodyCapped` (25 MiB) is private to `index.ts:317-351` and is for Replicate only. Check the `b64_json` length before decoding.                                                                                                                                                                                                                            |
| Error mapping    | `ProviderStartError`                                                                   | Map HTTP 400 with `error.code == "moderation_blocked"` to `moderation_blocked`. Map 429 to `provider_rate_limited` via `classifyStartFailure` (`replicate-webhook.ts:192,203`). Do not retry the billable call: one attempt per job.                                                                                                                          |
| `model_version`  | `recordJobPrediction` is async-only                                                    | Seam review F6 left a sync `modelVersion` to this change (seam `plan.md:231`). The response carried no `model` field in the study, so the recipe constant (`gpt-image-2.6-sunburst`) is the only value available.                                                                                                                                             |
| `/cancel`        | `index.ts:555-636` → `{canceled:false}` with a "synchronous call" warning (`:600-607`) | The billed call keeps running. When it lands, `markSucceeded` matches no row, the attempt deletes its own object, and a Sentry message is sent (`start-core.ts:398-403`). The final state is safe, but the call is still paid for. The seam flagged the Worker's "Replicate prediction was NOT stopped" text as misleading for sync (seam `research.md:230`). |
| Secret           | `deps.env`                                                                             | Read `OPENAI_API_KEY` in `prepare()`, following the tested pattern (`start-core.test.ts:203`) and the owner decision recorded in seam `plan.md:244`.                                                                                                                                                                                                          |
| Scrub            | `sentry-scrub.ts:334-340` has `Bearer`, `whsec_`, `r8_`, `sbp?_`, `eyJ`                | Add `sk-…` (`sk-proj-…`) to **both** this file and `src/lib/observability/sentry-scrub.ts`. `sentry-scrub.test.ts:96` checks that the two copies give identical output.                                                                                                                                                                                       |
| Bread params     | `buildBreadInput` reads `job.gamma/strength` (`providers.ts:132`)                      | Sunburst ignores them. Admission accepts null (`photo-job.schema.ts:23-37` makes them optional).                                                                                                                                                                                                                                                              |

**Runtime budget.** From the Supabase docs, re-read 2026-12-04 at `supabase.com/docs/guides/functions/limits` and `/background-tasks`:

- Wall clock is 150 s on Free and 400 s on paid plans.
- The request idle timeout is 150 s.
- CPU is 2 s per worker, and async I/O does not count toward it.
- Memory is 256 MB.
- `waitUntil` keeps the instance alive "until the promise … completes", capped by the same limits.

Production is on the Free plan, as checked through the Management API on 2026-11-26 (`context/archive/2026-11-26-cloud-ai-paths-admin/frame.md` § Verification). The study's p95 was 36.7 s and its worst slot 118 s, which included a 60 s backoff and a retry this change drops. One attempt fits. Base64 decoding of about 8.5 MB and a multipart body built from a source of at most 25 MB stay well under 256 MB. The CPU cost of `atob`/decoding on the 2 s budget has not been measured.

### 2. The study's recipe, as the port must reproduce it

The request is built by `scripts/s19/run-candidate.py:400-417` (`call_provider`), loaded from `scripts/gpt26/run.py:69-76`, with the config in `scripts/gpt26/configs/gpt26-wider.json:12-56`:

- `POST https://api.openai.com/v1/images/edits`, multipart, with `Authorization: Bearer`.
- Fields: `model=gpt-image-2.6-sunburst`, `prompt`, `size=WxH`, `quality=high`, `output_format=png`, `n=1`, `complexity=low`, `moderation=auto`. The file part is `image`, sent as `image/jpeg`.
- The prompt is verbatim at `gpt26-wider.json:15`. It costs 136 text tokens. Copy it byte for byte; do not paraphrase it.
- **Input preparation** (`scripts/s19/inputs.py:73-100`): EXIF transpose → RGB → ICC converted to sRGB (LittleCMS) → JPEG q95, `subsampling=0`, sRGB profile embedded, **EXIF stripped**. Inputs are **not downscaled** (up to 6016×4000; 50 MB limit). OpenAI billed 1,452–1,536 input image tokens even for 24 MP, which suggests it downsamples internally.
- **`size_rule`** (`run-candidate.py:117-132`, config `gpt26-wider.json:24-32`): the largest multiple-of-16 short edge such that `round(short·aspect/16)·16 ≤ 3840` and the area is at most 3,686,400. Refuse if the area falls under 655,360 or the aspect exceeds 3.0. Python's `round` is round-half-to-even. There is no cropping, and the aspect distortion is under 1%. Frozen test vectors from `scripts/gpt26/series/wider.json`:

  | Input     | Request size |
  | --------- | ------------ |
  | 3840×2560 | 2336×1552    |
  | 3840×2221 | 2512×1456    |
  | 4032×3024 | 2192×1648    |
  | 3072×4080 | 1664×2208    |
  | 4284×5712 | 1648×2192    |
  | 5145×3431 | 2320×1552    |
  | 6016×4000 | 2336×1552    |

- **Response** (`run-candidate.py:416-447`): `data[0].b64_json`, with `usage` read alongside. The output must decode as a PNG of exactly the requested size. It carries **no ICC profile** and is not resized back. A 24 MP photo therefore comes back at about 3.6 MP.
- **Moderation**: 1 of 17 first attempts was blocked at the **output** stage on a benign street scene (S17-07/1, `safety_violations=[sexual]`). The response was HTTP 400 with `{"error":{"code":"moderation_blocked","type":"image_generation_user_error",…}}`. The blocked call still took 29 s. Whether a blocked call is billed is unknown: the ledger has no usage for it.
- **Cost bound** (`run-candidate.py:135-149`): `(ceil(MP·1500)·30 + 3000·8 + 200·10)/1e6 + 0.01`, rounded up to the cent. 2512×1456 gives $0.21, the figure the change uses. Actual calls cost $0.070–0.087, about $0.08 on average. The bound is derived from GPT Image 2.5's token density and is not a published price.
- **Fidelity risk**: faces redrawn as different people, illegible neon turned into invented legible text, an invented flag, faint stars erased, the aurora darkened, a reflection added (`context/archive/2026-11-05-gpt-image-26-screen/evaluations/verdict.md:42-47`, `context/archive/2026-11-21-gpt-image-26-wider/frame.md:13-17`). The verdict was FAIL: 7 of 16 pairs at least a tie on fidelity, with 8 required (`context/archive/2026-11-21-gpt-image-26-wider/evaluations/verdict.md:3`).

### 3. Database and admission

- `cloud_paths` (`supabase/migrations/20261127120000_cloud_paths_and_db_caps.sql:74-94`):
  - The `id` CHECK is a pattern (`^[a-z0-9-]{1,32}$`), so `sunburst` passes.
  - `est_cost_usd numeric(10,4)`.
  - An active path must be enabled (`:90`), and a unique partial index allows one active path (`:94`).
  - Only `service_role` is granted, with SELECT and UPDATE and **no INSERT**, so a new path row needs a migration (`:117-123`).
- **Blocker**: `provider text … check (provider in ('replicate'))` (`supabase/migrations/20261204120000_provider_seam_marker.sql:156-158`). A new migration widens it. The header at `:134-136` says so.
- Admission (`20261204120000…sql:175-183, 228-231`): with `p_path_id` null it uses whichever path is active, and a non-null value only asserts that it matches the active path. `jobs.path_id` and `jobs.est_cost_usd` are snapshotted at admission (`20261127120000…sql:129-132, 277-278`). There is **no provider snapshot**: `/start` resolves the provider from the path at run time. That is safe only while a path's provider is immutable, and today it is read-only in the panel.
- Switching the active path goes only through `update_cloud_path(..., p_activate, ..., p_expected_revision)` (`supabase/migrations/20261203113101_cloud_policy_revisions.sql:34-95`), under the same advisory lock.
- The TS caller hardcodes `p_path_id: null` (`src/lib/services/photo-job.service.ts:130-139`). The handler maps reasons to 503 or 429 (`src/lib/services/cloud-create-job.handler.ts:78-85`). The response is `{jobId, uploadUrl, uploadToken, sourcePath}` (`src/types.ts:95-100`) and names no path.
- `jobs.error_code` is free text with no CHECK (`supabase/migrations/20260528120000_create_jobs_table.sql:37`). `moderation_blocked` needs no migration.
- **Admin panel needs no code change** for a second path:
  - The read is ordered over all rows (`src/lib/services/cloud-admin.handler.ts:137`).
  - The panel renders `state.paths.map` (`src/components/admin/CloudAdminPanel.tsx:597`) with enable and activate checkboxes (`:436-460`).
  - The provider is shown read-only (`:416`).
  - Integration tests already insert temporary paths, and `applyPolicy` resets the active path to bread (`tests/jobs.rls.test.ts:177-185, 1194, 1760`).

### 4. Enhance UI

- **One Cloud engine.** `EngineId = "local" | "cloud"` (`src/lib/engines/types.ts:9`). Local is the default (`src/components/enhance/EnhanceWorkspace.tsx:87`). The labels "Processing engine" and "Cloud AI" are frozen for E2E (`src/lib/enhance-strings.ts:8-11, 101-107`).
  - The owner's decision keeps the path an admin choice, so `EngineId` does not change.
  - The generative label goes **beside** the frozen button name, not into it.
- **Active path for the label.** `src/pages/index.astro:73-80` passes `isAuthenticated`, the Supabase settings, `accessToken` and `chromaEnabled`. `anon` and `authenticated` are revoked on `cloud_paths` (`20261127120000…sql:122`).
  - Read the active path server-side with a service-role client, as `src/pages/admin/cloud.astro` already does.
  - Pass it as a prop, e.g. `activeCloudPath: {id, provider} | null`.
  - Keep display copy in `enhance-strings`, keyed by path id, rather than showing the admin `label`.
- **Consent per photo.** Place the checkbox and warning in the signed-in pre-submit block (`EnhanceWorkspace.tsx:433-459`) and disable "Process with Cloud AI" until the box is ticked. Reset the consent in `handleAccepted` (`:246`) and `handleReset` (`:251`). The two other submit paths must honour it too:
  - **Try again** (`:527`).
  - The automatic re-submit after **Convert to RGB** (`:183-187`), which bypasses the button.
- **Bread parameter panel.** It is always rendered for Cloud (`EnhanceWorkspace.tsx:563-571`) and is wired to Bread (`ParameterPanel.tsx:64, 177-179`; `param-panel-helpers.ts:32`). Auto writes Bread values (`EnhanceWorkspace.tsx:146, 307`). For Sunburst:
  - Hide the panel.
  - Send no params at all three submit sites (`:186, :439, :527`). `deriveRequest` omits them when none are passed (`src/lib/services/cloud-upload.client.ts:111-117`).
- **Errors.** `deriveDisplayError` handles only `provider_rate_limited` (`src/components/hooks/cloud-job-decisions.ts:123-133`). Add:
  - a `moderation_blocked` branch;
  - a `STRINGS.cloudErrors.moderationBlocked` string (`enhance-strings.ts:231-243`);
  - a flag such as `isRgbaError` (`useCloudJob.ts:434`), so the workspace can decide whether **Try again** is shown.
- **Comparison and download.** `BeforeAfterSlider` keeps the original visible (`EnhanceWorkspace.tsx:365-372`). Download covers the result only (`DownloadButton.tsx:18-36`). The resolution note beside it (`:480-495`, copy at `enhance-strings.ts:163-164`) is where the altered-content warning and a smaller-output notice naturally go.
  - "Easy switch to Local" exists only as the toggle, and the same photo can then be processed locally (`:382-409`).
- **Timers.** `QUEUED_WATCHDOG_MS = 30_000`, `PROCESSING_WATCHDOG_MS = 300_000` and `SLOW_HINT_MS = 25_000` (`useCloudJob.ts:99-102`, pinned by `tests/cloud-timings.test.ts`) were sized for Bread's cold boot. They are generous for a single 37 s p95 attempt. The 25 s slow hint and the cold-boot copy (`enhance-strings.ts:151`) will show on most Sunburst jobs, and their text talks about a model starting up.
- **Chroma post-pass** runs on the client for **every** Cloud result when the flag is on (`useCloudJob.ts:356-364`). It is not provider-aware.
- **E2E impact.** Five specs drive Cloud, all clicking "Cloud AI" then "Process with Cloud AI":
  - `tests/e2e/seed.spec.ts`
  - `tests/e2e/north-star-cloud-result.spec.ts`
  - `tests/e2e/cloud-stall-surfaces-timeout.spec.ts`
  - `tests/e2e/chroma-postpass-on.spec.ts`
  - `tests/e2e/cloud-upload-orientation.spec.ts`

  If consent appears **only when Sunburst is active**, these Bread-path specs stay valid unchanged, and a new spec covers the generative path.

- **Copy that goes stale under Sunburst.** In `enhance-strings.ts`:
  - `:44`, "night-photo model";
  - `:63`, source deleted within 24 h;
  - `:67`, GPU time;
  - `:75` and `:151`, cold boot;
  - `:171`;
  - `:191` and `:207`, Bread tooltips.

  Also the guides `src/content/guides/what-ruins-night-photos.md:33,79`, `shoot-better-night-photos.md:92` and `shooting-in-difficult-light.md:63`. They are accurate only while Bread is active.

### 5. What the upload actually sends today

`prepareUpload` (`src/lib/services/cloud-upload.client.ts:77-92`) redraws only EXIF-orientation-tagged photos (tag 2–8). Every other file, PNG included, is PUT byte for byte, up to `MAX_FILE_BYTES = 25_000_000` (`src/lib/engines/image-helpers.ts:17`). As things stand, a Sunburst provider that forwards the source would send OpenAI:

- the user's original EXIF, **GPS included**;
- the original ICC profile (Display P3 from phones, unconverted);
- possibly a PNG.

The study sent a stripped sRGB JPEG. This is a privacy difference and a fidelity difference from what was evaluated. Server-side ICC conversion and re-encoding of a 24 MP image in Deno would not fit the 2 s CPU budget. That points to one of two options:

- **(a)** Client-side preparation for the generative path: canvas → sRGB JPEG q95. Canvas cannot set 4:4:4 chroma, and its colour management is browser-defined.
- **(b)** A server-side EXIF strip only, which is cheap because it rewrites the APP1 segment without decoding, with ICC left as is.

## Code References

- `supabase/functions/enhance/providers.ts:25-27,44-73,76,132,184-199`: provider contract, sync result, `ProviderStartError`, registry
- `supabase/functions/enhance/start-core.ts:234,255,313-437`: bounded read, 202 + `waitUntil`, `runPipeline`, error handling
- `supabase/functions/enhance/index.ts:188-218,232-235,317-351,555-636`: public URL swap, `waitUntil` lookup, upload, capped body reader, `/cancel`
- `supabase/functions/enhance/complete.ts:54-56,72-99`: result key and shared completion
- `supabase/functions/enhance/sentry-scrub.ts:331-342` and `src/lib/observability/sentry-scrub.ts`: secret patterns, which must stay identical
- `src/lib/services/photo-job.service.ts:130-166,186-211,245-262,302-327`: admission call (`p_path_id: null`), succeed, claim, fail
- `supabase/migrations/20261127120000_cloud_paths_and_db_caps.sql:74-132,277-278`: `cloud_paths`, `jobs.path_id`/`est_cost_usd` snapshot
- `supabase/migrations/20261204120000_provider_seam_marker.sql:134-164,175-231`: provider CHECK, marker, `admit_cloud_job`
- `supabase/migrations/20261203113101_cloud_policy_revisions.sql:34-95`: `update_cloud_path`
- `src/lib/services/cloud-create-job.handler.ts:78-85,139-141`: reason → HTTP mapping, env kill-switch
- `src/lib/services/cloud-admin.handler.ts:68-105,137` and `src/components/admin/CloudAdminPanel.tsx:416,436-460,597`: admin panel, already multi-path
- `src/pages/index.astro:73-80`: island props, the place to add the active path
- `src/components/enhance/EnhanceWorkspace.tsx:87,146,183-187,246-281,307,365-372,433-459,480-495,522-532,563-571`: engine state, submit sites, consent location, result block, parameter panel
- `src/components/hooks/useCloudJob.ts:99-102,232,270-283,356-364,434`: timers, Realtime, chroma post-pass
- `src/components/hooks/cloud-job-decisions.ts:123-133`: job error → message
- `src/lib/enhance-strings.ts:8-11,101-107,151,163-164,231-257`: frozen labels, copy, error strings
- `src/lib/services/cloud-upload.client.ts:77-92,111-117`: upload preparation, param omission
- `scripts/s19/run-candidate.py:117-175,345-447,564-676`, `scripts/s19/inputs.py:73-100`, `scripts/gpt26/configs/gpt26-wider.json:12-56`: the study's request, size rule, cost bound, input preparation

## Architecture Insights

- **Sync providers complete inside `/start`.** There is no callback, signature or SSRF allowlist. The trust boundary is the outbound call plus the bytes it returns, so the size cap on decoded output is the one input check left.
- **Counting follows the claim, not the outcome.** Every failure after the claim counts: moderation blocks, timeouts, isolate kills. A cancelled job counts too, and its call is still paid for. With caps of 3/day, a moderation block or a cancel uses a third of the day's budget. That is by design (`AGENTS.md` § Cloud AI cost protection).
- **Policy lives in one place.** Caps, budget and estimate for Sunburst must go only through the `cloud_paths` row and `admit_cloud_job`, with no app-side pre-check (lessons `:236`, `:287`).
- **The path is resolved twice, from two reads.** The page label is read at page load. The job's path is read at admission, and its provider at `/start`. Consent shown for one path can be spent on another if the admin switches in between. A non-null `p_path_id` sent with the create-job request would turn that into a `no_path` 503 instead. The owner's note says `p_path_id` stays `null`, so this is a decision to revisit, not an implementation detail.

## Historical Context (from prior changes)

- `context/archive/2026-12-03-cloud-ai-provider-seam/plan.md:76-85` ("What We're NOT Doing") hands these to this change:
  - the provider, key, parameters, estimate, path row and moderation;
  - E2E proof of the sync path;
  - hosted `waitUntil` verification;
  - the `sk-` scrub;
  - the sync `/cancel` stays a no-op.

  `:80` assumed Bread's typed `gamma`/`strength`, "Sunburst may generalise them". Not needed: Sunburst passes null. `:231` leaves sync `modelVersion` to this change.

- `context/archive/2026-12-03-cloud-ai-provider-seam/evaluations/waituntil-probe.md:7,84-104`: local edge-runtime probe, GO on 2026-12-04. 202 in 20–48 ms; 10, 40 and 60 s background tasks completed; a request pg_net abandons is not cancelled. Local runtime only, with a sleep as the fake provider.
- `context/archive/2026-12-03-cloud-ai-provider-seam/reviews/impl-review-ac9834a.md:46`: Bread now goes through the 1500 ms bounded read too. A 503 `lookup_unavailable` is expected behaviour, not a regression.
- `context/archive/2026-11-26-cloud-ai-paths-admin/frame.md` § Verification: Supabase limits and the Free plan checked 2026-11-26. The pg_net default timeout is unresolved: 2000 ms in the docs, 5000 ms in local 0.20.4, hosted unknown.
- `context/archive/2026-11-21-gpt-image-26-wider/{change.md,evaluations/verdict.md,evaluations/run.md}`: FAIL, cost, latency, the moderation block.
- `context/archive/2026-11-05-gpt-image-26-screen/evaluations/vendor-facts.md:24-44`: `complexity` and `moderation` semantics. Custom sizes are not confirmed by name for 2.6, though they worked for every size used.
- `context/foundation/roadmap.md:418`: the entry's four open questions are now answered in `change.md`. It has no acceptance line yet.
- `context/foundation/cloud-live-smoke.md:35-112` and `context/foundation/production-config.md:57,98+,245-312` are Replicate-only. They need OpenAI key, spend-control and hosted-pilot steps. The migration rollout template (`:245-301`) fits the new migration.
- Lessons that apply at plan time:
  - `:89`, size timeouts to the provider ceiling;
  - `:187`, silent degradation needs a log naming the consequence: missing key, sync `/cancel`, missing `waitUntil`;
  - `:236`/`:287`, one guarded write;
  - `:159`, gate adoption on a live probe: the hosted pilot;
  - `:245`, AGENTS.md's "today only `replicate`" and the docs that repeat it go stale when the CHECK widens.

## Related Research

- `context/archive/2026-12-03-cloud-ai-provider-seam/research.md`: the seam's research, which designed the sync shape.
- `context/archive/2026-12-03-cloud-ai-provider-seam/evaluations/waituntil-probe.md`: the local `waitUntil` probe.
- No companion files were written beside this report.

## Open Questions

Decisions for the owner, before `/rune-plan`:

1. **Consent vs active-path race.** Should create-job send the path the user consented to as `p_path_id`, so an admin switch yields 503 instead of an unconsented Sunburst job? This revisits "`p_path_id` stays `null`". The alternative is to accept the race during an owner-only pilot.
2. **Input to OpenAI.** The study sent a stripped sRGB JPEG; production would forward EXIF and GPS, the original ICC and possibly PNG. Options: (a) client-side sRGB JPEG redraw for the generative path; (b) a server-side EXIF/APP1 strip only; (c) forward as is. Option (c) sends location data to a third party.
3. **Chroma post-pass on Sunburst output.** It runs on every Cloud result today. It was never evaluated on GPT output.
4. **Try again after `moderation_blocked`.** The study's block was a false positive that passed on retry. A retry by the user costs a new slot, which is 1 of 3 per day.
5. **Provider timeout value.** Something like 120 s keeps a margin under the 150 s wall clock. Is a timeout reported as `start_failed` or as its own code?
6. **OpenAI spend ceiling.** Should the account get a hard spend ceiling, the counterpart of Replicate's prepaid credit with auto-reload off (`production-config.md` §7)?
7. **Output resolution.** Output is capped at about 3.7 MP and carries no ICC profile, so a 24 MP photo comes back at about 3.6 MP. Do we deliver it as is, with a resolution notice, or tag it sRGB?
8. **Stale copy.** Should landing, FAQ and guide copy, including "source deleted within 24 h" and the cold-boot hints, become path-aware or neutral?

Unverified facts, to settle with a spike or during the pilot (`/rune-spike gpt-image-26-sunburst-delivery`):

9. **`waitUntil` on the hosted runtime** is untested: the seam probe was local only. This is the pilot's first check, per `change.md`.
10. **Hosted pg_net `timeout_milliseconds` default** is unknown: 2000 ms in the docs, 5000 ms locally.
11. **CPU cost** of decoding about 8.5 MB of base64 and building the multipart body, against the 2 s per-worker budget. Not measured.
12. **Whether a `moderation_blocked` call is billed.** The study recorded no usage for the blocked attempt.
13. **OpenAI API data retention** for edit inputs, which affects the "deleted within 24 h" claim. This rests on prior knowledge only (abuse-monitoring retention of up to 30 days). It was not checked against OpenAI's current policy in this run.
14. **The $0.21 estimate** must be re-checked against hosted usage at the largest allowed size before access opens, as `change.md` already requires.

**Pilot review protocol.** Per the lesson _Count what an author would fix_ (`lessons.md:273`), write down before reading any pilot output:

- the classes that count as a "material content change": an altered identity, invented or altered legible text, an added or removed object, erased stars;
- how many cases pause Sunburst.

Otherwise the pause criterion in `change.md` gets defined after the fact.

## Follow-up Research 2026-12-04T21:30+01:00 — checking the proposed answers to Open Questions 1–8

A set of recommendations for Open Questions 1–8, and for the pilot pause rule, was pasted into the session. They are **proposals, not owner decisions** until the owner adopts them. Each claim was checked against the code and the study records.

| #   | Proposal                                                                                                  | Check                                                                                                                                                                                                       | Correction                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| --- | --------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Redraw every Sunburst upload client-side to an sRGB JPEG at q0.95                                         | Confirmed: a canvas re-encode writes no EXIF (`src/lib/engines/canvas-helpers.ts:60-75`). `redrawUprightJpeg` is a thin wrapper over `redrawToJpeg`.                                                        | **(a)** The redraw uses the shared `JPEG_QUALITY = 0.92` (`canvas-helpers.ts:11-12`). That constant is deliberately shared with Local and the post-pass, so q0.95 needs its own constant or parameter. **(b)** `redrawToJpeg` draws at full natural size with no pixel bound. An over-limit canvas rejects, and "the caller must not fall back" (`canvas-helpers.ts:86-92`). Today only orientation-tagged photos are redrawn. Redrawing **every** Sunburst photo extends that failure to every large photo on browsers with a canvas-area limit. Prior knowledge, unverified here: iOS Safari's limit is about 16.7 MP. Downscale inside the redraw instead: OpenAI billed only about 1,500 input image tokens even for 24 MP inputs, so a bound such as ≤ 12 MP is a small departure from the study's full-res input. Record it as one. **(c)** The redraw flattens alpha onto white, so the Bread-only "Convert to RGB" re-submit (`EnhanceWorkspace.tsx:183-187`) is unreachable on the Sunburst path. |
| 2   | Send the consented path as `p_path_id`                                                                    | Confirmed: `no_path` on mismatch (`supabase/migrations/20261204120000_provider_seam_marker.sql:130-131`). It maps to 503 `cloud_paused` (`src/lib/services/cloud-create-job.handler.ts:80`).                | None. A null prop (no active path) should send `null` or block the submit. This revises the 2026-12-04 note "`p_path_id` stays `null`", so the owner has to adopt it.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| 3   | Chroma post-pass off for Sunburst                                                                         | Confirmed. `chromaEnabled` is computed server-side (`src/pages/index.astro:33-36`). On success the post-pass's JPEG feeds both the slider and the download (`src/components/hooks/useCloudJob.ts:356-364`). | None. Keep the E2E override's precedence when adding the path condition.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| 4   | Show Try again after `moderation_blocked`                                                                 | The reasoning holds: Start over plus reselecting the photo costs the same slot.                                                                                                                             | **Required, whatever the copy:** an unknown `error_code` falls back to the row's `error_message` (`src/components/hooks/cloud-job-decisions.ts:126-129`). For a moderation block that is OpenAI's text, `safety_violations=[sexual]` included. Map `moderation_blocked` explicitly, and do not surface raw OpenAI error text for any Sunburst failure.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| 5   | 120 s timeout, own code `provider_timeout`                                                                | Max latency was 36.7 s over 23 calls (17 wider + 6 screen): confirmed.                                                                                                                                      | **(a)** `provider_timeout` needs its own branch in `deriveDisplayError`. Otherwise the user sees the raw message, not `STRINGS.cloudErrors.timeout` (`src/lib/enhance-strings.ts:233`). **(b)** The 150 s limit is per **worker**: "a worker can serve multiple requests or process background tasks" (Supabase limits page, re-read 2026-12-04). A job that lands on a worker already part-way through its life may get less than 150 s, so 120 s does not guarantee completion. Watch for it in the hosted pilot. The fallback (the 300 s watchdog and `/reap`, counted) already covers it.                                                                                                                                                                                                                                                                                                                                                                                                              |
| 6   | Dedicated prepaid OpenAI project, auto-recharge off, about $10                                            | Arithmetic confirmed: $10 / $6.30 ≈ 1.6 months; $10 / (30 × $0.08) ≈ 4.2 months.                                                                                                                            | OpenAI's billing controls were not checked here (prior knowledge: project budgets have been alert-only). The proposal already says to confirm a hard stop in the dashboard.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| 7   | Deliver as is                                                                                             | Confirmed: `resolutionNote` (`src/lib/enhance-strings.ts:163-164`). Bread's 1536 px long-edge cap (`src/lib/engines/result-scaling.ts:4`).                                                                  | None.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| 8   | In-app copy now, landing page and guides before the beta; no 24 h claim on Sunburst; consent names OpenAI | Consistent with §4 and Open Question 13.                                                                                                                                                                    | None.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |

**Pause rule.**

- Confirmed: 0 of 22 GPT outputs were rated `significant` or `severe` (16 wider + 6 screen).
- Confirmed: both S17-07 screen outputs redrew faces as different people (`context/archive/2026-11-05-gpt-image-26-screen/evaluations/verdict.md:46-47`).
- **Correction:** the wider study rated 10 of 16 GPT sides `minor` and 6 `none` (`context/archive/2026-11-21-gpt-image-26-wider/evaluations/verdict.md:23-38`), not 11.
- Note: the owner rated faces that became "different people" `minor`. A threshold of "one `significant`/`severe`" is therefore permissive by the owner's own past scale. The widened warning is what carries face risk, not the pause rule.
- The widened warning copy and the new pause rule replace wording the owner fixed in `change.md` on 2026-12-04. Both need the owner's adoption.
