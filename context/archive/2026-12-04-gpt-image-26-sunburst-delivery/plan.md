# GPT-Image-2.6 Sunburst Delivery Implementation Plan

## Overview

This plan adds GPT-Image-2.6 Sunburst as a second Cloud AI path: provider `openai`, path `sunburst`. It plugs into the provider seam as a synchronous provider. The admin picks the active path in `/admin/cloud`. When Sunburst is active, the enhance page:

- labels Cloud AI as a generative edit;
- asks for consent once per photo;
- redraws the photo to an EXIF-free sRGB JPEG in the browser;
- hides the Bread parameter panel;
- warns beside Download that content may have changed.

A maintainer-only bypass of the DB pause lets the owner run the hosted pilot while public Cloud stays paused. Every owner decision is recorded in [`change.md`](change.md). The codebase map is in [`research.md`](research.md).

## Current State Analysis

- **Synchronous providers are already supported** (origin: code, built by the predecessor). `CloudProvider` (`supabase/functions/enhance/providers.ts:44-59`) has `mode: "sync"`, a pre-claim `prepare` and a `start` that returns `{kind:"sync", bytes, contentType}`. `runStart` (`supabase/functions/enhance/start-core.ts:147-157`) answers 202 and runs sign → claim → call → complete inside `waitUntil`. `completeJobWithResult` stores `photos/{user_id}/{job_id}/result.{attemptId}.png`. The registry holds only `replicate` (`providers.ts:184-186`).
- **The provider gets a signed URL, not bytes** (`ProviderStartDeps`, `providers.ts:40-42`). OpenAI's `/v1/images/edits` takes a multipart file.
- **The DB allows only `replicate`.** The CHECK is at `supabase/migrations/20261204120000_provider_seam_marker.sql:156-158`, and there is no `sunburst` row. `cloud_paths` has no INSERT grant, so a path needs a migration (`20261127120000_cloud_paths_and_db_caps.sql:117-123`).
- **Admission always uses the active path.** `createPhotoJob` passes `p_path_id: null` (`src/lib/services/photo-job.service.ts:138`). `admit_cloud_job` already returns `no_path` when a non-null id does not match the active path (`20261204120000…sql:130-131`). The handler maps `no_path` to 503 `cloud_paused` (`src/lib/services/cloud-create-job.handler.ts:80`).
- **Nothing lets only the maintainer through a pause.** Env `CLOUD_DAILY_CAP=0` answers 503 before any database work (`cloud-create-job.handler.ts:139-141`), and the DB `paused` flag returns `paused` (`20261204120000…sql:124-126`). Production has both set. `isAdmin(userId, admins)` exists (`src/lib/admin-access.ts:40`), and `ADMIN_USER_IDS` is already a server secret.
- **The page does not know the active path.** `src/pages/index.astro:73-80` passes `isAuthenticated`, the Supabase settings, `accessToken` and `chromaEnabled`. `chromaEnabled` is decided server-side (`index.astro:33-36`).
- **The upload forwards the user's bytes.** `prepareUpload` (`src/lib/services/cloud-upload.client.ts:77-92`) redraws only photos tagged with an EXIF orientation. Everything else goes out byte for byte, EXIF/GPS included. `submitCloudJob` accepts an injected `prepare` (`cloud-upload.client.ts:100-104`). `redrawToJpeg` (`src/lib/engines/canvas-helpers.ts:60-75`) draws at full size, uses the shared `JPEG_QUALITY = 0.92`, and has no pixel bound.
- **Unknown job error codes show the raw row text.** `deriveDisplayError` (`src/components/hooks/cloud-job-decisions.ts:126-129`) falls back to `error_message`. For an OpenAI failure that would show OpenAI's own text. The column also reaches the user outside the UI: signed-in users can SELECT every column of their own rows (`supabase/migrations/20260528120000_create_jobs_table.sql:117`), and Realtime broadcasts the row (`:137`). The watchdog's timeout route writes `error_code: "timeout"` with app copy (`src/lib/services/timeout.handler.ts:88-92`).
- **Chroma post-pass** runs on every Cloud result and re-encodes it to JPEG (`src/components/hooks/useCloudJob.ts:356-364`).
- **E2E never runs `/start`.** The CI serve env sets `CLOUD_PIPELINE_ENABLED=false` (`.github/workflows/ci.yml:384-388`). The DB trigger is a no-op without the Vault secrets (`supabase/migrations/20260608120000_jobs_webhook_vault.sql:32-38`), and they are not set locally. Bread specs stand in for the callback through a fixture server on `host.docker.internal:8787` (`tests/e2e/helpers/fixture-server.ts`). Playwright runs `fullyParallel`, with cloud specs serialized in chained projects (`playwright.config.ts:51-75`).
- **Runtime limits.** Re-read from the Supabase docs on 2026-12-04: wall clock 150 s on Free (production plan, checked 2026-11-26), and it is per **worker**; CPU 2 s per worker (async I/O excluded); memory 256 MB. `waitUntil` is bounded by the same limits.
- **The study's recipe.** `scripts/s19/run-candidate.py:117-175,400-447`, `scripts/s19/inputs.py:73-100` and `scripts/gpt26/configs/gpt26-wider.json:12-56`. The size rule and its seven frozen vectors are in `research.md` §2.

### Carried from predecessor

| Item                                                                                             | Source (path + finding)                                                         | Disposition                                                                                     | Addressed in |
| ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- | ------------ |
| The Sunburst provider: key, parameters, estimate, path row, moderation handling                  | `context/archive/2026-12-03-cloud-ai-provider-seam/plan.md:78`                  | carried forward                                                                                 | Phases 1, 3  |
| Who chooses the path                                                                             | seam `plan.md:79`; `context/archive/2026-11-26-cloud-ai-paths-admin/plan.md:62` | resolved: admin chooses; client confirms via `p_path_id` (`change.md`, both rounds)             | Phase 2      |
| GPT USD estimate                                                                                 | seam `plan.md:41`; paths-admin `plan.md:62`                                     | resolved: `0.2100`, 3/day, 30/month (`change.md`)                                               | Phase 1      |
| Bread parameters may need generalising                                                           | seam `plan.md:80`                                                               | resolved: not needed, Sunburst sends none and admission keeps them nullable                     | Phase 4      |
| End-to-end proof of the sync path, trigger to browser                                            | seam `plan.md:81`                                                               | carried forward: the spec stands in for the trigger (the trigger itself was proven by seam 3.6) | Phase 5      |
| Hosted `waitUntil` verification                                                                  | seam `plan.md:82`, `plan-brief.md:102`                                          | carried forward                                                                                 | Phase 7      |
| `/cancel` no-op for sync providers, and copy that says "Replicate prediction was NOT stopped"    | seam `plan.md:83`, `research.md:230`                                            | carried forward                                                                                 | Phase 3      |
| `sk-…` pattern in the Sentry scrub                                                               | seam `plan.md:84`                                                               | carried forward                                                                                 | Phase 3      |
| `openai` in the `cloud_paths.provider` CHECK                                                     | seam `plan.md:158`                                                              | carried forward                                                                                 | Phase 1      |
| `modelVersion` for sync results                                                                  | seam `plan.md:231`, `reviews/plan-review.md` F6                                 | carried forward                                                                                 | Phase 3      |
| Bread through the 1500 ms bounded read: a 503 `lookup_unavailable` is expected, not a regression | seam `reviews/impl-review-ac9834a.md:46`                                        | carried forward as a known behaviour, no work                                                   | —            |

Every review finding in the predecessor's six reports is `FIXED`, and there is no `follow-ups/`. The paths-admin rows in the predecessor's own carry table are closed by the predecessor (marker) or by this change (path choice, estimate).

## Definitions

| Term                   | Decided meaning                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | Origin                                                                                                     | On degenerate data                                                                                                                                                                                                                             | Verified by |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- |
| Active path            | The one `cloud_paths` row with `is_active and enabled`                                                                                                                                                                                                                                                                                                                                                                                                                                                               | product (`cloud-ai-paths-admin`)                                                                           | No active row, or the read fails → page prop `null`: Cloud's Process area shows the `cloud_paused` maintenance copy and create-job is never called; label and FAQ render the non-Sunburst text. Admission `no_path` → 503                      | 2.1, 4.1    |
| The path the user saw  | The active path id the page rendered, sent as a required `pathId` on create-job                                                                                                                                                                                                                                                                                                                                                                                                                                      | user (2026-12-04, round 2)                                                                                 | Admin switches between page load and submit → `no_path` → 503 maintenance message. A missing or legacy body without `pathId` → 400 `invalid_body`, whose message asks the user to reload the page                                              | 1.2, 2.1    |
| Consent per photo      | A checkbox that must be ticked before the first Sunburst submit of the current photo. It holds for Try again on the same photo, and clears on a new photo or Start over                                                                                                                                                                                                                                                                                                                                              | plan; owner confirmed 2026-12-05 (plan-review F10)                                                         | Fail, then Try again → no new tick. New photo → unticked. Convert-to-RGB never runs on this path                                                                                                                                               | 5.1, 4.6    |
| Sunburst failure codes | `moderation_blocked` (400 with `error.code` = `moderation_blocked`), `provider_timeout` (120 s abort), `provider_billing_limit` (exactly these `error.code` values: `project_spend_limit_exceeded`, `organization_spend_limit_exceeded`, `api_key_spend_limit_exceeded`, `credit_balance_exhausted`, `insufficient_quota`, `billing_hard_limit_reached`; or `error.type` = `insufficient_quota`), `provider_rate_limited` (any other 429, e.g. `rate_limit_exceeded`, `slow_down`), `start_failed` (everything else) | user (round 2) + product + OpenAI docs (spend-limits, rate-limits and error-codes guides, read 2026-12-04) | Each maps to its own copy. No OpenAI error text is written to the job row, which the user's browser receives through RLS and Realtime; OpenAI's detail goes only to the Edge log. `provider_billing_limit` also sends a dedicated Sentry alert | 3.2, 4.1    |
| Request size           | The study's `size_rule`: largest multiple-of-16 short edge with `round_half_even(short·aspect/16)·16 ≤ 3840` and area ≤ 3,686,400; refuse only if aspect > 3.0. The input's size does not matter, only its aspect: 320×240 → 2192×1648 and 1×1 → 1920×1920, so a small photo comes back at about 3.6 MP, generatively upscaled. The study's `min_pixels` check (655,360) cannot fire for aspect ≤ 3.0 and stays only as a defensive Edge branch                                                                      | product (study); small inputs accepted by the owner 2026-12-05 (plan-review F2)                            | Exact half rounds to even. Aspect > 3.0 is refused in the browser before admission (and defensively in the Edge). A small photo is sent; one of 1 MP or less is in the pilot sample (7.7)                                                      | 3.2, 4.1    |
| Redraw bound           | The browser redraws to at most 12,000,000 px, keeping the aspect ratio, then encodes JPEG at quality 0.95                                                                                                                                                                                                                                                                                                                                                                                                            | user (round 2: "about 12 MP or less")                                                                      | Exactly 12 MP is kept. 12,000,001 px is scaled down. A redraw failure → `prepareFailed`, no job                                                                                                                                                | 4.1         |
| Pilot output           | A delivered (`succeeded`) Sunburst result from the owner's private photos, none from S17                                                                                                                                                                                                                                                                                                                                                                                                                             | user (round 2)                                                                                             | Blocked or timed-out jobs are listed in the attempt ledger and do not count toward the 10; they count toward the failure hold (next row)                                                                                                       | 7.7         |
| Pause trigger          | One output rated `significant`/`severe` on the study's scale, or one change of a kind the warning does not name                                                                                                                                                                                                                                                                                                                                                                                                      | user (round 2)                                                                                             | A `minor` face redraw does not pause it (the warning covers faces)                                                                                                                                                                             | 7.7         |
| Failure hold           | Sunburst is held for review if 3 or more admitted Sunburst jobs fail, with any code, before the 10th delivered output. Every admitted job goes in the pilot's attempt ledger                                                                                                                                                                                                                                                                                                                                         | owner (2026-12-05, plan-review F5)                                                                         | Check (d)'s forced failure and jobs the owner cancels are listed but do not count                                                                                                                                                              | 7.8         |

## Desired End State

When this plan is done, the admin can enable and activate `sunburst` in `/admin/cloud`. With Sunburst active:

1. A signed-in user who picks Cloud AI sees "Cloud AI · Generative edit", the widened warning, and an unticked consent that says the photo goes to OpenAI. The Bread sliders are hidden.
2. After ticking and processing, the browser uploads an upright, EXIF-free sRGB JPEG of at most 12 MP. Create-job carries `pathId: "sunburst"`.
3. `/start` answers 202. Inside `waitUntil` it downloads the source, calls `/v1/images/edits` once with the study's recipe, and stores the PNG. The Realtime push shows the result in the slider, with the original still visible and the warning beside Download.
4. A moderation block, a timeout, a rate limit or a billing limit each gets its own message. The job counts. No OpenAI error text is shown or stored in the job row, and a billing limit alerts the owner in Sentry.
5. With Bread active, nothing a user sees changes, except that create-job now sends `pathId: "bread"`.
6. A maintainer in `ADMIN_USER_IDS` can submit while production is paused (env `0` and DB `paused`). Everyone else still gets 503. Caps and budgets apply to the maintainer too.
7. The hosted pilot record shows the 10 outputs and their review against the pause rule, and an attempt ledger checked against the failure hold. It also shows a completed hosted `waitUntil` job, a counted provider failure, and the estimate checked at the largest size.

### Key Discoveries:

- `submitCloudJob(file, params, prepare)` already takes an injected `prepare` (`src/lib/services/cloud-upload.client.ts:100-104`). The Sunburst redraw is a new `prepare`, not a new upload path.
- `runPipeline`'s catch writes `err.errorCode` for a `ProviderStartError` (`start-core.ts:228`), so new codes need no core change. It also writes `err.message` to `jobs.error_message`, so the provider's messages must hold no OpenAI text.
- `markJobSucceeded` does not write `model_version` today: `MarkJobSucceededCommand` (`src/types.ts:107-112`) has no such field, and its only conditional write is `replicate_prediction_id` (`photo-job.service.ts:193`). `CompletionInput` does not carry it either. Phase 3 adds both.
- The trigger no-ops without Vault secrets, so the E2E stack can enable the pipeline for `/start` without Bread jobs reaching Replicate.
- The admission lock key `20260828140191` serializes path edits and admissions (`20261204120000…sql:115`). The new function version must keep it.

## What We're NOT Doing

- **Opening the public beta**, meaning unpausing env and DB for everyone. That is an owner decision after the pilot record (Phase 7), outside this plan.
- **Stripping EXIF for Bread uploads.** Bread receives EXIF today. That is a separate change (`change.md`, round 2).
- **Retries.** No retry of the OpenAI call in any form: one attempt per admitted job (`change.md`).
- **Stopping a billed Sunburst call on cancel.** The call cannot be stopped. `/cancel` stays a no-op for sync providers, and its copy is corrected.
- **Upscaling, ICC tagging, or resizing the output back.** Delivered as is (`change.md`, round 2).
- **Per-job actual-cost storage in the DB.** Actual usage goes to a structured Edge log line, read alongside the OpenAI dashboard (assumption below).
- **A distinct "path changed, reload" message.** A path mismatch keeps the 503 maintenance copy (`change.md`, round 2).
- **Changing `gamma`/`strength` columns or `admit_cloud_job`'s parameter list beyond the bypass flag.**
- **Rewriting the landing page and guides for a public audience.** This change makes the on-page FAQ path-aware and the guides neutral. Marketing copy for the beta launch is out of scope.

## Implementation Approach

Order follows the data flow: schema → admission API → Edge provider → UI → browser proof → documentation → hosted rollout.

- The provider logic lives in a side-effect-free sibling module (`openai-images.ts`), the same env-free-core split as `replicate-create.ts`, so `deno test` drives it with injected `fetch`.
- The admin bypass is one flag on the existing guarded write. It skips only the pause, never a cap or budget.
- The UI keeps one `"cloud"` engine. The active path is a server-rendered prop that switches the label, consent, panel, prepare step and copy.

**Assumptions made without asking** (each can be overturned cheaply):

- The provider reads the source through a new `readSource` dependency, a storage download by `source_path`, not over the public signed URL. Signing still runs pre-claim, because it is the upload-race check.
- Source dimensions come from the JPEG SOF or PNG IHDR header in the Edge. There is no decode.
- The redraw bound is exactly 12,000,000 px.
- `model_version` is `gpt-image-2.6-sunburst`.
- Each completed or failed OpenAI call logs one structured line: job id, request size, usage tokens, and cost at the study's rates.
- `pathId` is **required** in the create-job body. An old cached page then fails with 400 instead of reaching Sunburst without consent. Cloud is paused during the deploy, so no user is affected.

## Critical Implementation Details

- **Timing and lifecycle.** The 120 s OpenAI abort must start just before the `fetch`, not at `/start`. Source download and decode come first. The 150 s limit is per worker, so a job can still be killed earlier. The 300 s client watchdog and `/reap` remain the backstop, and the claim has already counted the job.
- **Size refusal.** The Edge's own size refusal (aspect > 3; its `too_small` branch cannot fire for aspect ≤ 3 and is kept only defensively) runs **after** the claim, because the bytes are read in `start`, so it counts. That is acceptable only because the browser refuses the same photos before admission. Keep the two rules identical, with the shared constants in one module that both sides import or mirror under a parity test.
- **Admission function.** Changing `admit_cloud_job`'s argument list creates a new overload unless the old signature is dropped. The migration must `drop function` the 7-argument version, create the 8-argument one, and restate revoke/grant. A stale overload would keep a no-bypass path callable and make a 7-key call ambiguous to PostgREST. Declare the new argument `p_bypass_pause boolean default false`. With only the 8-argument function present, PostgREST resolves a 7-key call to it with the default (a parameter with a default may be omitted — PostgREST docs and `Plan.hs` `matchesParams`, read 2026-12-04). So the deployed Worker, a reverted Worker and the existing test helpers keep admitting, unbypassed.
- **Seam safety.** `E2E_OPENAI_BASE_URL` must be honoured only when it parses as `http:` with host `localhost`, `127.0.0.1`, `::1` or `host.docker.internal`. In any other case the provider throws in `prepare` (pre-claim, slot freed) and says why. Otherwise a mis-set secret would send the real key to an arbitrary host.
- **No OpenAI text in the job row.** `runPipeline` writes the thrown message to `jobs.error_message`, which the user's browser receives. Every message the `openai` provider throws is a fixed, user-safe sentence plus the HTTP status and OpenAI's `error.code`. OpenAI's `error.message` goes only to `deps.warn` (the Edge log).

## Phase 1: Database — Sunburst path and maintainer bypass

### Overview

One migration lets the provider be `openai`, seeds the `sunburst` path (disabled, inactive), and gives admission a pause-bypass flag for the maintainer.

### Changes Required:

#### 1. Migration

**File**: `supabase/migrations/20261205120000_sunburst_path_and_pilot_bypass.sql`

**Intent**: Admit a second provider and path without changing what is active, and let a maintainer submit through the DB pause while every cap and budget still applies.

**Contract**:

- `cloud_paths.provider` CHECK becomes `provider in ('replicate','openai')`, replacing the constraint by name.
- Insert the `sunburst` row: label `GPT-Image-2.6 Sunburst (OpenAI)`, `provider 'openai'`, `enabled false`, `is_active false`, `est_cost_usd 0.2100`, `daily_cap 3`, `monthly_cap 30`. Use `on conflict (id) do nothing`.
- `admit_cloud_job` gains a trailing `p_bypass_pause boolean default false`. The old 7-argument signature is dropped, so exactly one overload remains, and the function is recreated with the same body, lock key and predicate. The only body change is `if not found or (v_settings.paused and not p_bypass_pause) then return 'paused'`. A missing settings row and `p_env_cap <= 0` still return `paused`.
- Revoke from `public`, `anon` and `authenticated`, and grant execute to `service_role` on the new signature.
- The header records why the bypass skips only the pause, that the env kill-switch bypass lives in the handler (Phase 2), and why the argument defaults to `false` (7-key callers resolve to the new function, unbypassed).

#### 2. Integration tests

**File**: `tests/jobs.rls.test.ts`

**Intent**: Pin the new behaviour against the live local DB.

**Contract**: New cases:

- (a) The `openai` provider is accepted, and any other value is rejected by the CHECK.
- (b) `sunburst` exists disabled and inactive after migration, and Bread stays active.
- (c) Activating `sunburst` through `update_cloud_path` makes admission snapshot `path_id='sunburst'` and `est_cost_usd=0.2100`.
- (d) `p_path_id='bread'` while Sunburst is active returns `no_path` and inserts nothing.
- (e) With `paused=true`, `p_bypass_pause=false` returns `paused` and `true` admits.
- (f) With `paused=true` and a bypass, a used-up daily cap still returns `daily_cap`.
- (g) A missing settings row still returns `paused` with a bypass.
- (h) Only one `admit_cloud_job` overload exists (`pg_proc` count = 1).
- (i) A 7-key call still admits, and with `paused=true` it returns `paused`. The existing `admit` and `admitRpc` helpers (`tests/jobs.rls.test.ts:284`, `:1525`) stay unchanged and serve as this case.

`applyPolicy` restores Bread active and `sunburst` disabled after each case. The predicate-parity test's `::regprocedure` cast (`tests/jobs.rls.test.ts:815`) is updated to the 8-argument signature.

### Success Criteria:

#### Automated Verification:

- Migration applies on a fresh local stack: `npx supabase db reset` — not run: writes
- Integration suite passes, including the new cases: `npx vitest run tests/jobs.rls.test.ts` — not run: needs a local Supabase stack and Phase 1 output
- Type checking passes: `npm run typecheck` — at planning: exit 0

#### Manual Verification:

- The owner reads the migration header and confirms the bypass skips only the pause — surface: supabase/migrations/20261205120000_sunburst_path_and_pilot_bypass.sql

---

## Phase 2: Admission API — required `pathId` and the admin bypass

### Overview

Create-job carries the path the user saw, and a maintainer passes both pause gates.

### Changes Required:

#### 1. Request contract

**Files**: `src/types.ts`, `src/lib/services/photo-job.schema.ts`

**Intent**: Make the confirmed path part of the request.

**Contract**: `CreatePhotoJobRequest.pathId: string`, required. Zod: `pathId: z.string().regex(/^[a-z0-9-]{1,32}$/)`, the same pattern as `cloud_paths.id`. `CreatePhotoJobCommand` gains `pathId` and `bypassPause: boolean`.

#### 2. Admission call and handler

**Files**: `src/lib/services/photo-job.service.ts`, `src/lib/services/cloud-create-job.handler.ts`, `src/pages/api/enhance/cloud/create-job.ts`

**Intent**: Pass `p_path_id` and `p_bypass_pause`. A user in `ADMIN_USER_IDS` skips the env-`0` kill-switch.

**Contract**:

- `createPhotoJob` sends `p_path_id: cmd.pathId` and `p_bypass_pause: cmd.bypassPause`.
- `CreateCloudJobInput` gains `isAdmin: boolean`. The route computes it with `isAdmin(user?.id, admins)` from `src/lib/admin-access.ts`.
- The handler skips the env-`0` early 503 when `isAdmin`. In that case it sends `NO_ENV_CEILING` as `p_env_cap`, and DB caps still apply. A positive env ceiling still applies to admins.
- Non-admins are unchanged. Remove the stale comment "only one path (Bread) exists today".
- A zod failure on `pathId` returns 400 `invalid_body` with "This page is out of date. Reload it and try again.", not the `fileExtension` text (`cloud-create-job.handler.ts:131`).

#### 2a. Client threading until Phase 4 (owner decision 2026-12-05)

**Files**: `src/lib/services/cloud-upload.client.ts`, `src/components/hooks/useCloudSubmit.ts`, `tests/cloud-upload.client.test.ts`, `tests/photo-job.service.test.ts`, `tests/jobs.rls.test.ts`

**Intent**: A required `pathId` breaks `deriveRequest`'s type and would make every Cloud submit a 400 until Phase 4. Thread it through now so every gate stays green and Bread behaves as before.

**Contract**: `submitCloudJob(file, {pathId, params?, prepare?})` sends `pathId` in the create-job body. `useCloudSubmit` passes a clearly marked temporary `"bread"` constant, which Phase 4 replaces with the `activeCloudPath` prop. The existing test call sites gain `pathId: "bread"` (and `bypassPause: false` / `isAdmin: false` where the command or input requires them); no expected result changes.

#### 3. Tests

**Files**: `tests/cloud-create-job-schema.test.ts`, `tests/cloud-create-job.handler.test.ts`

**Intent**: Pin the contract.

**Contract**: Cases:

- a missing or malformed `pathId` → 400 with the reload message;
- `pathId` forwarded as `p_path_id`;
- non-admin with env `0` → 503 before any RPC;
- admin with env `0` → RPC called with `p_bypass_pause: true` and `p_env_cap: NO_ENV_CEILING`;
- admin with a DB `paused` reply → 503;
- admin with env `5` → `p_env_cap: 5`.

### Success Criteria:

#### Automated Verification:

- Unit tests pass: `npm run test:unit` — at planning: exit 0 — the new cases do not exist yet
- Type checking passes: `npm run typecheck` — at planning: exit 0
- Linting passes: `npm run lint` — at planning: exit 0

#### Manual Verification:

- The owner confirms the admin bypass cannot be reached by a non-admin, from the route and handler code — surface: src/lib/services/cloud-create-job.handler.ts, src/pages/api/enhance/cloud/create-job.ts

---

## Phase 3: Edge — the `openai` provider

### Overview

Register a sync provider that downloads the source, computes the request size, makes one `/v1/images/edits` call with the study's recipe, and returns PNG bytes. Map every failure to a code, and close the seam's observability items.

### Changes Required:

#### 1. Env-free core

**File**: `supabase/functions/enhance/openai-images.ts`

**Intent**: Everything testable without network or env: recipe constants, size rule, header parsing, multipart body, response parsing and error classification.

**Contract**:

- `SUNBURST_RECIPE`: `model "gpt-image-2.6-sunburst"`, `quality "high"`, `complexity "low"`, `moderation "auto"`, `output_format "png"`, `n 1`, and the prompt copied byte for byte from `scripts/gpt26/configs/gpt26-wider.json:15`.
- `requestSize(w, h): {width, height} | {refused: "too_small" | "aspect"}`. A port of `run-candidate.py:117-132` with round-half-to-even, and the limits as named constants. The `too_small` result cannot occur for aspect ≤ 3.0 (Definitions); keep it as a defensive branch.
- `readImageDimensions(bytes)` for JPEG (SOF0–SOF15, excluding DHT/JPG/DAC) and PNG (IHDR). It throws on anything else.
- `buildEditsForm(bytes, contentType, size)` returns a `FormData` with fields in the study's order and file part `image`.
- `parseEditsResponse(json)` returns `Uint8Array`. It checks `data[0].b64_json`, the `b64_json` length cap before decoding (≤ 34,000,000 chars, which is 25 MB decoded and matches the bucket), the PNG signature, and that the IHDR dimensions equal the requested size. It returns `usage` for logging.
- `classifyOpenAiFailure(status, body)` returns an error code per Definitions, from an explicit list of `error.code` values, never a substring match.
- `failureMessage(code, status, openAiCode)` returns the fixed, user-safe sentence the provider throws. It never includes OpenAI's `error.message`.
- `estimateUsd(usage)` uses the study's rates (`gpt26-wider.json:45-56`).

The prompt and the size limits get a parity test against `scripts/gpt26/configs/gpt26-wider.json`.

#### 2. Provider and wiring

**Files**: `supabase/functions/enhance/providers.ts`, `supabase/functions/enhance/start-core.ts`, `supabase/functions/enhance/complete.ts`, `supabase/functions/enhance/index.ts`, `src/lib/services/photo-job.service.ts`, `src/types.ts`

**Intent**: Register `openaiProvider` (`id "openai"`, `mode "sync"`). Give sync providers the source bytes, and record `model_version`.

**Contract**:

- `prepare` reads `OPENAI_API_KEY` and resolves the base URL. The default is `https://api.openai.com`. `E2E_OPENAI_BASE_URL` is accepted only for the loopback/`host.docker.internal` `http:` origins (Critical Implementation Details). A missing key or a refused base URL rejects pre-claim.
- `ProviderStartDeps` gains `readSource(): Promise<{bytes: Uint8Array; contentType: string}>`. `index.ts` implements it as a service-role storage download of `job.source_path`.
- `ProviderDeps` gains `alert(message: string): void`. `index.ts` wires it to a Sentry `captureMessage` at level `error`.
- The module header's "Today only `replicate` (Bread) is registered" (`providers.ts:14-16`) names both providers.
- `start` does the following, in order:
  1. reads the source and its dimensions;
  2. computes the size; a refusal throws `ProviderStartError(…, "start_failed")` with a size message;
  3. POSTs the form with `Authorization: Bearer` and `AbortSignal.timeout(120_000)`; an abort becomes `provider_timeout`;
  4. classifies a non-2xx via `classifyOpenAiFailure` and throws `ProviderStartError(failureMessage(…), code)`. A bounded OpenAI detail (status, `error.code`, truncated `error.message`) goes only to `deps.warn`, never into the thrown message, because the core writes that message to `jobs.error_message`. On `provider_billing_limit` it also calls `deps.alert` with "OpenAI spend or billing limit reached: every Sunburst job fails until the limit is raised";
  5. parses the response;
  6. logs one structured usage line through `deps.warn` or a new `deps.log`;
  7. returns `{kind:"sync", bytes, contentType:"image/png", modelVersion: SUNBURST_RECIPE.model}`.
- `ProviderStart`'s sync variant gains `modelVersion: string`. `CompletionInput` carries it. `MarkJobSucceededCommand` gains an optional `modelVersion`, and `markJobSucceeded` writes it only when given, as it does `replicatePredictionId`.
- `PROVIDERS` gains `openai`.

#### 3. Observability and `/cancel` copy

**Files**: `supabase/functions/enhance/sentry-scrub.ts`, `src/lib/observability/sentry-scrub.ts`, `supabase/functions/enhance/sentry-scrub.test.ts`, `supabase/functions/enhance/index.ts`, `src/lib/services/cancel.handler.ts`

**Intent**: Never send an OpenAI key to Sentry, and stop telling an operator that a Replicate prediction kept running when the job was Sunburst.

**Contract**:

- Add a pattern for `sk-[A-Za-z0-9_-]{20,}` (covers `sk-proj-…`) to **both** scrub copies. The parity test keeps them identical, and a new case redacts a bare key inside an error message.
- `/cancel` for a provider without `cancel` logs that the synchronous call cannot be stopped, still completes, and its result will be discarded.
- The Worker-side cancel warning stops naming Replicate when the Edge answers `{canceled:false}` for a sync job.

#### 4. Deno tests

**Files**: `supabase/functions/enhance/openai-images.test.ts`, `supabase/functions/enhance/start-core.test.ts`, `supabase/functions/enhance/complete.test.ts`

**Intent**: Pin the recipe, the rule and every failure path with injected `fetch`.

**Contract**: Cases:

- the seven frozen size vectors from `research.md` §2, plus exact-half ties, small inputs (320×240 → 2192×1648, 1×1 → 1920×1920), aspect exactly 3.0, and 3.0001;
- JPEG/PNG header parsing, including a JPEG with an APP1 segment before SOF;
- form field order and values, and prompt parity;
- missing key → pre-claim failure, slot freed (`fromStatus: "queued"`);
- a non-allowed `E2E_OPENAI_BASE_URL` → pre-claim failure;
- 400 `moderation_blocked` → `moderation_blocked`, job counted;
- abort → `provider_timeout`;
- 429 without a billing code → `provider_rate_limited`;
- each billing code in Definitions, and `error.type` `insufficient_quota`, → `provider_billing_limit`, with one `deps.alert` call; 429 `rate_limit_exceeded` and `slow_down` → `provider_rate_limited`;
- 500 → `start_failed`;
- an oversized `b64_json` → refused before decode;
- a wrong output size → `start_failed`;
- success → `complete` called with PNG bytes and `modelVersion`, and `completeJobWithResult` passes `modelVersion` to `markSucceeded` (`complete.test.ts`);
- for every failure path, the written `errorMessage` contains no text from OpenAI's `error.message`;
- the usage line is logged on success and on failure.

### Success Criteria:

#### Automated Verification:

- Deno type check passes: `deno check --config supabase/functions/enhance/deno.json supabase/functions/enhance/` — at planning: exit 0
- Deno tests pass: `deno test --config supabase/functions/enhance/deno.json supabase/functions/enhance/` — at planning: exit 0 (59 passed) — the new cases do not exist yet
- Unit tests pass, scrub parity included: `npm run test:unit` — at planning: exit 0
- Type checking passes: `npm run typecheck` — at planning: exit 0

#### Manual Verification:

- The owner compares the ported prompt and recipe with `scripts/gpt26/configs/gpt26-wider.json` — surface: supabase/functions/enhance/openai-images.ts

---

## Phase 4: Enhance UI — path-aware Cloud

### Overview

The page learns the active path on the server. On Sunburst it shows the label, consent, warning and copy, redraws the photo, hides the Bread panel and maps every Sunburst error.

### Changes Required:

#### 1. Server-side active path

**Files**: `src/pages/index.astro`, `src/lib/services/cloud-path.service.ts`

**Intent**: Read the active path once per request with a service-role client, and derive `chromaEnabled` from it.

**Contract**:

- `readActiveCloudPath(admin): Promise<{id: string; provider: string} | null>` runs `select id, provider from cloud_paths where is_active and enabled`. On error it returns `null` and logs. The page renders, and the workspace treats `null` as unavailable (Definitions).
- `chromaEnabled` becomes the existing value (E2E override precedence kept) AND the active path id equal to `bread`.
- The FAQ answers and the How-it-works Cloud card (`enhance-strings.ts:44`, "sends the photo to a night-photo model") render path-aware. On Sunburst, "deleted within 24 hours", "GPU time", "night-photo model" and the cold-boot answer are replaced by neutral text that names OpenAI. A `null` path renders the non-Sunburst text.
- New prop `activeCloudPath`.

#### 2. Strings and error mapping

**Files**: `src/lib/enhance-strings.ts`, `src/components/hooks/cloud-job-decisions.ts`, `src/components/hooks/useCloudJob.ts`

**Intent**: Add the Sunburst copy and map every Sunburst code. Raw provider text never reaches the row (Phase 3), so the display keeps its fallback.

**Contract**:

- New `STRINGS.generative` group:
  - `label`: "Generative edit", shown beside the frozen "Cloud AI" button, not inside its accessible name;
  - `consent`: names OpenAI and the per-photo nature;
  - `warning`: the round-2 text;
  - `slowHint`: a neutral wait message, no cold boot.
- New `cloudErrors` entries: `moderationBlocked` (the round-2 copy), `providerBillingLimit` ("Cloud AI is temporarily unavailable. Please use the Local engine."), `providerTimeout`, which reuses the `timeout` text, and `cloudUnavailable`, the `cloud_paused` body's text, for a `null` active path.
- `deriveDisplayError` maps `moderation_blocked`, `provider_timeout` and `provider_billing_limit`. Its fallback to `error_message` stays: on Sunburst the row holds only app-written text (Phase 3), so app copy such as the watchdog's `timeout` message still shows. There is no `allowRawMessage` flag.

#### 3. Workspace

**Files**: `src/components/enhance/EnhanceWorkspace.tsx`, `src/components/hooks/useCloudSubmit.ts`, `src/lib/services/cloud-upload.client.ts`, `src/lib/engines/canvas-helpers.ts`

**Intent**: Wire the Sunburst behaviour behind `activeCloudPath?.id === "sunburst"`.

**Contract**:

- `useCloudSubmit.submit(options: {pathId; params?; prepare?})`. Every submit site sends `pathId` from the prop. Bread keeps its params, and Sunburst sends none.
- `redrawToSrgbJpeg(file, {maxPixels: 12_000_000, quality: 0.95})` in `canvas-helpers.ts`. It uses its own quality constant and leaves the shared `JPEG_QUALITY` untouched. It scales down when over the bound, draws onto a white fill, and then refuses a photo whose aspect exceeds 3.0, with copy naming the reason. It does not refuse small photos (Definitions, "Request size").
- With `activeCloudPath === null`, Cloud's Process area shows `cloudErrors.cloudUnavailable`, and create-job is never called.
- Consent state is unticked on a new photo (`handleAccepted`) and on Start over (`handleReset`), and holds otherwise. The Process button is disabled until it is ticked.
- `ParameterPanel` is not rendered on Sunburst.
- The warning is rendered beside Download.
- On Sunburst the slow hint shows `generative.slowHint` instead of `coldStartHint`.
- The convert-to-RGB re-submit is unreachable on this path; the redraw flattens alpha. Add an assertion or comment.

#### 4. Unit tests

**Files**: `tests/cloud-job-decisions.test.ts`, `tests/cloud-upload.client.test.ts`, `tests/canvas-redraw-bound.test.ts`, `tests/cloud-path.service.test.ts`

**Intent**: Pin the mapping, the request body and the bound arithmetic.

**Contract**: Cases:

- each new code → its message;
- a `failed` row with `error_code: "timeout"` shows the timeout copy (the watchdog backstop);
- a `null` active path → Cloud unavailable and no create-job request, through a pure `isCloudUnavailable(activeCloudPath)` helper in `cloud-job-decisions.ts`;
- `deriveRequest` with `pathId` and no params;
- bound arithmetic (exactly 12 MP kept; 12,000,001 scaled; aspect preserved within 1 px);
- browser size refusal agrees with the Edge `requestSize` on the frozen vectors and the small inputs (parity);
- `readActiveCloudPath` returns `null` on error and on zero rows.

### Success Criteria:

#### Automated Verification:

- Unit tests pass: `npm run test:unit` — at planning: exit 0 — the new cases do not exist yet
- Type checking passes: `npm run typecheck` — at planning: exit 0
- Linting passes: `npm run lint` — at planning: exit 0
- Production build contains the new copy: `npm run build && grep -rl "Generative edit" dist/` — not run: writes

#### Manual Verification:

- With Bread active, the page looks and behaves as before — surface: src/components/enhance/EnhanceWorkspace.tsx, src/pages/index.astro
- With Sunburst active locally, the label, consent, warning, hidden sliders and FAQ wording read correctly — surface: src/lib/enhance-strings.ts, src/components/enhance/EnhanceWorkspace.tsx, src/pages/index.astro

---

## Phase 5: Consenting to a Sunburst edit ends in its result in the slider, with the warning shown

### Overview

E2E phase, driven by `/rune-e2e`. The risk: the sync path, from `/start` to the browser, never runs end to end, and the consent gate could be bypassed. Phases 3–4 build the feature.

### Changes Required:

- `tests/e2e/sunburst-generative-edit.spec.ts`. The spec:
  - activates `sunburst` (service role, `update_cloud_path`);
  - signs in, picks `tests/e2e/fixtures/exif-gps.jpg`, and asserts Process is disabled until consent;
  - submits, then POSTs `/start` itself with the serve env's bearer, standing in for the trigger;
  - asserts the result renders, the warning is visible, and the image part the OpenAI stub recorded carries no EXIF or GPS. The source object cannot be read back: `markJobSucceeded` deletes it on success (`photo-job.service.ts:198-200`);
  - restores Bread in cleanup.
- `tests/e2e/helpers/openai-stub.ts`: the fixture server answers `POST /v1/images/edits` with a b64 PNG of the requested `size`, and records the request for assertions.
- `tests/e2e/fixtures/exif-gps.jpg`: a synthetic JPEG with an EXIF GPS IFD, generated in this repository like `orient-*.jpg`, with its recipe in `tests/e2e/fixtures/README.md`. It derives from no third-party material, so the test-photograph rule does not apply.
- `playwright.config.ts`: a `cloud-sunburst` project with `dependencies: ["setup", "chromium", "cloud-chroma"]`, so the path switch never overlaps another Cloud spec. Add the spec to the `chromium` project's `testIgnore` (`playwright.config.ts:58`), or it also runs there, in parallel with the cloud chain.
- `.github/workflows/ci.yml` serve env: `CLOUD_PIPELINE_ENABLED=true`, a generated `DB_WEBHOOK_SECRET`, `OPENAI_API_KEY=sk-e2e-not-a-real-key`, `E2E_OPENAI_BASE_URL=http://host.docker.internal:8787`, and the never-in-prod comment. Enabling the pipeline is safe there because the trigger has no Vault secrets (`20260608120000_jobs_webhook_vault.sql:36-38`). `tests/e2e/cloud-stall-surfaces-timeout.spec.ts` asserts, on its own job, that `provider_called_at` stays null with the pipeline enabled. The same edit updates the comment at `ci.yml:324` ("The provider call stays disabled (CLOUD_PIPELINE_ENABLED=false below)").

### Success Criteria:

#### Automated Verification:

- The Sunburst spec passes: `npx playwright test tests/e2e/sunburst-generative-edit.spec.ts` — not run: needs Phase 4 output and a local stack
- The full E2E gate passes: `npm run test:e2e` — not run: needs a local stack
- Playwright lists the new project: `npx playwright test --list` — at planning: exit 0 — the new project does not exist yet

#### Manual Verification:

- The owner reviews the spec against `tests/e2e/RULES.md` (locators, no timeouts, cleanup) — surface: tests/e2e/sunburst-generative-edit.spec.ts, tests/e2e/helpers/openai-stub.ts, tests/e2e/cloud-stall-surfaces-timeout.spec.ts

**Implementation Note**: `/rune-e2e` drives this phase — one reviewed test, proven by a single-spec run and a staged deliberate break; `/rune-implement` hands it off.

---

## Phase 6: Correct every pointer

### Overview

Write the new facts into their canonical homes and update each pointer in the same commit, following the lesson _Writing a fact into its canonical home_.

### Changes Required:

**Files**: `AGENTS.md`, `idea-notes.md`, `context/foundation/production-config.md`, `context/foundation/cloud-live-smoke.md`, `context/foundation/test-plan.md`, `context/foundation/roadmap.md`, `src/content/guides/what-ruins-night-photos.md`, `src/content/guides/shoot-better-night-photos.md`, `src/content/guides/shooting-in-difficult-light.md`

**Intent**: The repo states what is true after this change, and nothing else.

**Contract**: The pointer checklist. Grep the **old** phrasing for each item:

1. `AGENTS.md:20`: "today only `replicate`" → `replicate` and `openai`, and "(today only `bread`)" → `bread` and `sunburst`. `production-config.md` holds no live copy of this claim; its seam rollout entry is a dated record and stays.
2. The `E2E_ALLOWED_OUTPUT_ORIGIN` warning in `AGENTS.md` gains `E2E_OPENAI_BASE_URL`, and the same paragraph in `cloud-live-smoke.md`.
3. `production-config.md`:
   - Edge secrets list and credential inventory: add `OPENAI_API_KEY`;
   - a new OpenAI cost-controls section: project `lumina-prod-sunburst`, the $10 enforced limit, the model allowlist, the Restricted key, auto-reload OFF, all as set 2026-12-04;
   - the admin pause-bypass;
   - the migration rollout entry.
4. `cloud-live-smoke.md`: a sync-path section with the Phase 7 checks.
5. `test-plan.md`: the R1 note for the sync path (watchdog plus `/reap`), the §5 flip-ON row, the spec count at `:124`, and the §6.3 "Run locally" Edge serve env at `:235-237`. That env gains `CLOUD_PIPELINE_ENABLED=true`, `OPENAI_API_KEY=sk-e2e-not-a-real-key`, `E2E_OPENAI_BASE_URL=http://host.docker.internal:8787` and the `DB_WEBHOOK_SECRET` the spec shares; without them a local `npm run test:e2e` fails on the new spec.
6. `AGENTS.md` Cloud AI cost protection: `admit_cloud_job`'s new argument and the admin bypass, and `p_path_id` is now sent.
7. `idea-notes.md`: the Sunburst line, "delivery is a separate change" → shipped behind the pause.
8. The three guides: "dedicated night-photo model" → neutral wording.
9. `roadmap.md:418`: the decisions and an acceptance line (status handled by the workflow).

### Success Criteria:

#### Automated Verification:

- Formatting passes: `npm run format:check` — at planning: exit 0 (after formatting this plan)
- No stale single-provider or single-path claim remains: `grep -n -i -e "today only \`replicate\`" -e "today only \`bread\`" AGENTS.md supabase/functions/enhance/providers.ts`— at planning: exit 0 (2 matches, re-run 2026-12-05) — expected until Phases 3 and 6, after which it exits 1. The earlier scope,`context/foundation`, also matched the dated `roadmap.md:435` record, so it could never exit 1

#### Manual Verification:

- The owner reads the new OpenAI section of `production-config.md` and the sync-path smoke steps — surface: context/foundation/production-config.md, context/foundation/cloud-live-smoke.md

---

## Phase 7: Production rollout and maintainer pilot

### Overview

Ship behind both pauses, prove the hosted sync path, then run the 10-output pilot and record it against the pause rule. Every step changes production or spends money, so each needs the owner.

**Where the records land.** `master` is PR-only, and rebase-merge rewrites branch SHAs.

- The pre-registration section of `pilot.md` is written and committed in the implementation PR, before the merge. Sunburst can be activated only after that PR deploys (step 5 follows step 4), so master history alone proves the pre-registration precedes every pilot job.
- Everything after the merge goes in a follow-up PR from `master`: the hosted checks, the attempt ledger, the ratings, the verdict and every Phase 7 Progress mark. That PR cites master SHAs only.
- The pilot runs at the seeded 3 jobs/day. That means at least four UTC days for 10 delivered outputs plus check (d). If the owner raises the `sunburst` daily cap in `/admin/cloud` for the pilot, `pilot.md` records the raise and its restore.

### Changes Required:

**File**: `context/changes/gpt-image-26-sunburst-delivery/evaluations/pilot.md`

**Intent**: The dated record of the rollout and the pilot.

**Contract**: Sections in order:

- Pre-registration, written and committed in the implementation PR before the merge. It records:
  - the pause rule and the failure hold;
  - the sample: 10 delivered outputs from the owner's private photos, with ≥ 2 faces, ≥ 2 signage, ≥ 2 night skies, one 16:9 at the maximum area, and one photo of 1 MP or less. A photo counts toward every category it meets, and every Sunburst output delivered after activation counts in order, including those from hosted checks (a), (b) and (e) (owner decision 2026-12-05);
  - the review method: full size, against the original.
- Rollout steps with their dates.
- Hosted checks.
- Attempt ledger: every admitted Sunburst job, with outcome, error code, duration and the usage/cost line.
- Per-output ratings.
- Estimate check.
- Verdict: continue, hold (failure hold reached), or pause Sunburst.

Rollout steps, in this order:

1. `npx supabase db push --dry-run`, which lists only the new migration.
2. `npx supabase db push`, applying it before merge (template: `production-config.md` § migration rollout).
3. `npx supabase secrets set OPENAI_API_KEY=…`, typed by the owner.
4. Merge, then confirm the `deploy` job succeeded for the merge commit.
5. In `/admin/cloud`, enable and activate `sunburst`, with env `0` and DB `paused` unchanged.

Hosted checks:

- **(a)** A maintainer job completes after a 202. The Edge log shows the `waitUntil` task finishing and the usage line.
- **(b)** The result opens in the app as the owner.
- **(c)** A non-admin account gets 503.
- **(d)** An invalid key value briefly set in secrets gives a failed job (OpenAI 401, unbilled) that counts in `read_cloud_usage`. Then restore the key.
- **(e)** The 16:9 maximum-area photo's usage cost is at or below $0.21.

### Success Criteria:

#### Automated Verification:

- The migration is applied to production: `npx supabase db push` — artifact: `context/changes/gpt-image-26-sunburst-delivery/evaluations/pilot.md` — not run: external
- (paid) The hosted pilot runs 10 delivered outputs: the maintainer submits through the app — artifact: `context/changes/gpt-image-26-sunburst-delivery/evaluations/pilot.md` — not run: paid

#### Manual Verification:

- The migration dry run lists only `20261205120000_sunburst_path_and_pilot_bypass.sql` — surface: context/changes/gpt-image-26-sunburst-delivery/evaluations/pilot.md
- The deploy job succeeded for the merge commit — surface: context/changes/gpt-image-26-sunburst-delivery/evaluations/pilot.md
- Hosted checks (a)–(e) pass — surface: context/changes/gpt-image-26-sunburst-delivery/evaluations/pilot.md
- The pre-registration is committed before the first pilot output — surface: context/changes/gpt-image-26-sunburst-delivery/evaluations/pilot.md
- The owner rates the 10 outputs and records the verdict against the pause rule — surface: context/changes/gpt-image-26-sunburst-delivery/evaluations/pilot.md
- The attempt ledger lists every admitted Sunburst job, and the failure hold is applied — surface: context/changes/gpt-image-26-sunburst-delivery/evaluations/pilot.md

---

## Testing Strategy

### Unit Tests:

- Create-job schema and handler: `pathId` and its reload message, admin bypass of env `0`, env ceiling for admins (Phase 2).
- Error mapping, including the watchdog `timeout` copy on Sunburst; the `null`-path decision; the request body; the redraw bound; size-rule parity with the Edge, small inputs included (Phase 4).
- Sentry scrub `sk-` redaction and copy parity (Phase 3).

### Integration Tests:

- `tests/jobs.rls.test.ts`: CHECK widening, seeded path, admission snapshot on Sunburst, `p_path_id` mismatch, bypass of the pause only, caps under bypass, single overload, 7-key callers unbypassed (Phase 1).
- Deno tests with injected `fetch` for every OpenAI outcome, the explicit billing-code list and its alert, no OpenAI text in a written error, `modelVersion` reaching `markSucceeded`, and the core's counting (Phase 3).

### E2E Tests:

- Phase 5: consent gate, then stubbed sync path, result, warning, and no EXIF or GPS in the image the stub received. The stall spec checks that `provider_called_at` stays null with the pipeline on.

### Manual Testing Steps:

1. Locally with Bread active: process a photo with Cloud AI. Everything is as before.
2. Locally, activate Sunburst: the label, consent, warning and FAQ wording appear and the sliders disappear. Try again after a stubbed `moderation_blocked` keeps the consent.
3. Hosted pilot: Phase 7.

## Performance Considerations

- Edge memory: the source is at most about 6 MB (a 12 MP JPEG at q0.95), plus the `b64_json` string capped at 34 M chars, plus about 6.4 MB decoded. That is well under 256 MB.
- Edge CPU (2 s per worker): base64 decode and form building are native. Hosted check (a) reads the CPU time from the function log. If it is close to the limit, the pilot records it as a risk.
- Browser: a 12 MP canvas redraw sits within mobile canvas limits. Larger photos are scaled down first.

## Migration Notes

- The migration is additive. The new path is disabled, and the function keeps the same semantics with `p_bypass_pause=false`.
- **Deploy order.** The old Worker calls `admit_cloud_job` with 7 keys. The 7-argument signature is dropped, but the new argument defaults to `false`, so those calls resolve to the new function, unbypassed. The migration can be applied before the merge with no admission window.
- Rollback: deactivate `sunburst` in `/admin/cloud`, which needs no deploy. A code revert needs no migration: the reverted Worker's 7-key call gets the default.

## References

- Research: `context/changes/gpt-image-26-sunburst-delivery/research.md`, including its follow-up section
- Decisions: `context/changes/gpt-image-26-sunburst-delivery/change.md`
- Predecessor: `context/archive/2026-12-03-cloud-ai-provider-seam/plan.md`
- The study: `scripts/s19/run-candidate.py`, `scripts/s19/inputs.py`, `scripts/gpt26/configs/gpt26-wider.json`, `context/archive/2026-11-21-gpt-image-26-wider/evaluations/verdict.md`
- Similar implementation: `supabase/functions/enhance/replicate-create.ts` (env-free core); `tests/e2e/north-star-cloud-result.spec.ts` (stand-in for an external call)

## Progress

> Convention: `- [ ]` pending, `- [x]` done, `- [-]` not applicable (` — n/a: <reason>` required). Append ` — <commit sha>` when a step lands. A Manual row takes ` — accepted at <full sha>` when a human confirms it. Do not rename step titles. See `references/progress-format.md`.

### Phase 1: Database — Sunburst path and maintainer bypass

#### Automated

- [x] 1.1 Migration applies on a fresh local stack — 143a9de
- [x] 1.2 Integration suite passes, including the new cases — 143a9de
- [x] 1.3 Type checking passes — 143a9de

#### Manual

- [x] 1.4 The owner reads the migration header and confirms the bypass skips only the pause — accepted at ea9dee43eb7e58c6276f17709af48087bc90070e

### Phase 2: Admission API — required `pathId` and the admin bypass

#### Automated

- [x] 2.1 Unit tests pass — f0c69cb
- [x] 2.2 Type checking passes — f0c69cb
- [x] 2.3 Linting passes — f0c69cb

#### Manual

- [x] 2.4 The owner confirms the admin bypass cannot be reached by a non-admin — accepted at ea9dee43eb7e58c6276f17709af48087bc90070e

### Phase 3: Edge — the `openai` provider

#### Automated

- [x] 3.1 Deno type check passes — 4a1b344
- [x] 3.2 Deno tests pass — 4a1b344
- [x] 3.3 Unit tests pass, scrub parity included — 4a1b344
- [x] 3.4 Type checking passes — 4a1b344

#### Manual

- [x] 3.5 The owner compares the ported prompt and recipe with the study config — accepted at ea9dee43eb7e58c6276f17709af48087bc90070e

### Phase 4: Enhance UI — path-aware Cloud

#### Automated

- [x] 4.1 Unit tests pass — cf684c8
- [x] 4.2 Type checking passes — cf684c8
- [x] 4.3 Linting passes — cf684c8
- [x] 4.4 Production build contains the new copy — cf684c8

#### Manual

- [x] 4.5 With Bread active, the page looks and behaves as before — accepted at ea9dee43eb7e58c6276f17709af48087bc90070e
- [x] 4.6 With Sunburst active locally, the label, consent, warning, hidden sliders and FAQ wording read correctly — accepted at ea9dee43eb7e58c6276f17709af48087bc90070e

### Phase 5: Consenting to a Sunburst edit ends in its result in the slider, with the warning shown

#### Automated

- [x] 5.1 The Sunburst spec passes — 20f4fcf
- [x] 5.2 The full E2E gate passes — 20f4fcf
- [x] 5.3 Playwright lists the new project — 20f4fcf

#### Manual

- [x] 5.4 The owner reviews the spec against tests/e2e/RULES.md — accepted at ea9dee43eb7e58c6276f17709af48087bc90070e

### Phase 6: Correct every pointer

#### Automated

- [x] 6.1 Formatting passes — d27752e
- [x] 6.2 No stale provider claim remains — d27752e

#### Manual

- [x] 6.3 The owner reads the new OpenAI section and the sync-path smoke steps — accepted at ea9dee43eb7e58c6276f17709af48087bc90070e

### Phase 7: Production rollout and maintainer pilot

#### Automated

- [x] 7.1 The migration is applied to production — 3a3b8e8
- [x] 7.2 (paid) The hosted pilot runs 10 delivered outputs — ea9dee4

#### Manual

- [x] 7.3 The migration dry run lists only the new migration — accepted at ea9dee43eb7e58c6276f17709af48087bc90070e
- [x] 7.4 The deploy job succeeded for the merge commit — accepted at ea9dee43eb7e58c6276f17709af48087bc90070e
- [x] 7.5 Hosted checks (a)–(e) pass — accepted at ea9dee43eb7e58c6276f17709af48087bc90070e
- [x] 7.6 The pre-registration is committed before the first pilot output — accepted at ea9dee43eb7e58c6276f17709af48087bc90070e
- [x] 7.7 The owner rates the 10 outputs and records the verdict against the pause rule — accepted at ea9dee43eb7e58c6276f17709af48087bc90070e
- [x] 7.8 The attempt ledger lists every admitted Sunburst job, and the failure hold is applied — accepted at ea9dee43eb7e58c6276f17709af48087bc90070e
