---
date: 2026-12-03T22:49:08+01:00
researcher: Claude (Opus 5.5)
git_commit: 43b75d22a344b1bb243d8e6c6808a6b240a338f2
branch: master
repository: lumina-clean-ai
topic: "Where the Cloud AI pipeline is coupled to Replicate/Bread, and what a provider seam must cut"
tags: [research, codebase, cloud-ai, edge-function, enhance, admit_cloud_job, cloud_paths, replicate, provider-seam]
status: complete
last_updated: 2026-12-03
last_updated_by: Claude (Opus 5.5)
---

# Research: Cloud AI provider seam

**Date**: 2026-12-03T22:49:08+01:00
**Researcher**: Claude (Opus 5.5)
**Git Commit**: 43b75d2
**Branch**: master
**Repository**: lumina-clean-ai

## Research Question

What does a provider seam need to change so that a non-Replicate Cloud AI path can run behind `/start`? The roadmap names three parts (`context/foundation/roadmap.md:417`):

1. A provider interface behind `/start`.
2. A provider-neutral "reached the provider" marker for the counted-job predicate.
3. A synchronous completion path that fits the 2 s pg_net trigger window.

The first consumer will be GPT-Image-2.6 Sunburst on OpenAI `v1/images/edits`. That call is synchronous, has a p95 of about 37 s, and returns the image bytes inline. It is the next change, not this one.

## Summary

- **The pipeline is Bread on Replicate from end to end, and nothing reads the path.** `cloud_paths` and `jobs.path_id` exist (`cloud-ai-paths-admin`), but they are used only at admission. The app passes `p_path_id: null` (`src/lib/services/photo-job.service.ts:137-138`). The Edge Function never mentions `path_id` (0 matches in `supabase/functions/enhance/index.ts`). `/start` always builds a Bread prediction (`index.ts:328-344`). `cloud_paths` has no provider or kind column (`supabase/migrations/20261127120000_cloud_paths_and_db_caps.sql:74-91`).
- **The "reached the provider" marker is `replicate_prediction_id`, and it appears in three live places that must change together.** They are the `admit_cloud_job` predicate (`20261127120000…:237`), the `read_cloud_usage()` predicate (`:399`) and the partial index `jobs_billable_created_at_idx` (`20260828120000_atomic_cloud_daily_cap.sql:132-134`). An integration test asserts that the panel's usage equals admission's (`tests/jobs.rls.test.ts:1909-1943`).
- **The marker is written after the provider call, and a success write can erase it.** `recordJobPrediction` writes the id after Replicate has created the prediction (`index.ts:370-379`). Plan review F7 of `cloud-ai-paths-admin` accepted this window as ambiguous for Bread. `markJobSucceeded` writes `replicate_prediction_id: cmd.replicatePredictionId ?? null` (`photo-job.service.ts:192`), so a caller that passes no id nulls the column.
- **There is no completion path other than the Replicate webhook.** The only route that turns `processing` into `succeeded` is `/callback`. It verifies a svix HMAC (`index.ts:464-489`), fetches the output from an SSRF allowlist of `*.replicate.delivery` only (`src/lib/services/replicate-webhook.ts:253-273`), uploads it to `photos/{user}/{job}/result.{ext}` (`index.ts:576-584`) and calls `markJobSucceeded`. The upload, the result-path convention and the status helpers are already provider-neutral.
- **The 2 s pg_net window is real, and nothing uses a background task.** The enqueue trigger calls `net.http_post(fn_url||'/start', …, {jobId})` without `timeout_milliseconds` (`20260608120000_jobs_webhook_vault.sql:41-46`), so the pg_net default applies. _(2026-12-04 update: the installed local pg_net 0.20.4 defaults to 5000 ms, while the Supabase docs say 2000 ms and the hosted value is unverified. The plan treats 2 s as the response target, and the Phase 1 probe enforced it with an explicit `timeout_milliseconds => 2000` (`evaluations/waituntil-probe.md`).)_ Every route awaits all its work before responding. There is no `EdgeRuntime.waitUntil` anywhere in `src/` or `supabase/`. Bread fits because `/start` returns once the prediction is created. A 37 s synchronous call does not fit.
- **The browser already accepts any completion shape.** `useCloudJob.ts` subscribes to `jobs` UPDATEs and does a catch-up read on every SUBSCRIBED (`src/components/hooks/useCloudJob.ts:229-239,266-290`). It reads the result from Storage, never from a provider URL. A job that finishes before the subscription starts is still picked up. The watchdogs are 30 s queued and 300 s processing (`:99-102`), so a 37 s p95 fits.
- **The tests pin Replicate in four layers.** E2E completes jobs with a signed Replicate `/callback`. Integration tests pin the counted predicate on `replicate_prediction_id`. Vitest covers `replicate-webhook.ts`. Deno covers only the extracted modules, because `index.ts` cannot be imported, so no route handler has a test.

## Detailed Findings

### Edge Function `enhance` (`supabase/functions/enhance/`)

- **Routing.** `POST` to a pathname ending in `/start`, `/callback`, `/reap` or `/cancel` is dispatched by `endsWith` (`index.ts:699-718`). `verify_jwt = false` (`supabase/config.toml:383-384`). `/start`, `/reap` and `/cancel` check a `DB_WEBHOOK_SECRET` bearer with `digestEquals` (`index.ts:122-133`).
- **`/start`, step by step (`index.ts:260-407`).**
  1. Bearer check and `{jobId}` parse.
  2. The `CLOUD_PIPELINE_ENABLED` gate. Off means 200 `skipped`, and the job stays queued.
  3. `getJobById`. A job that is not queued gets `skipped`.
  4. Requires `REPLICATE_API_TOKEN`.
  5. Signs a 3600 s source READ URL. The TTL is sized for Replicate cold boots (`:84-93`). The signed URL's origin is rewritten to `EDGE_FUNCTION_URL` (`:220-231`).
  6. Builds the callback URL. `assertHttpsCallback` enforces https unless `ALLOW_WEBHOOKLESS_PREDICTION=true` (`:174,185-194`).
  7. Builds the Bread body: `version: BREAD_VERSION`, `buildBreadInput(url, {gamma, strength})`, `webhook` and `webhook_events_filter: ["completed"]` (`:328-344`; `src/lib/services/bread.ts:14-43`).
  8. `claimJobForProcessing`, queued → processing (`:346-349`).
  9. `createPredictionWithBurstRetry`: 3 attempts, retries on 429 only, 30 s per attempt (`replicate-create.ts:28-108`; `index.ts:107,353-355`).
  10. `recordJobPrediction` (`:370-379`).
  11. Returns 200 `processing`.
- **The `/start` catch block (`index.ts:381-406`).**
  - If a prediction was created but its id was not recorded, it cancels the prediction.
  - It sends the error to Sentry.
  - `classifyStartFailure` maps 429 to `provider_rate_limited` and anything else to `start_failed` (`replicate-webhook.ts:203-205`).
  - It calls `markJobFailed`, which also deletes the source, and returns 500.
- **`/callback` (`index.ts:451-623`).**
  - Signature and freshness check, ±300 s.
  - A missing or terminal job gets 200 `ignored`.
  - A processing job with a null id gets **409** `prediction_id_pending`, and Replicate retries (`:522-526`).
  - An id mismatch gets `ignored`.
  - `mapPredictionToOutcome` (`replicate-webhook.ts:175-189`).
  - The SSRF check plus `E2E_ALLOWED_OUTPUT_ORIGIN`.
  - `readBodyCapped`, 25 MB cap and 30 s timeout (`index.ts:108,415-449,570`).
  - Upsert upload. The extension comes from the content type (`replicate-webhook.ts:219-233`).
  - `markJobSucceeded` (`index.ts:590`). If the job already turned terminal, the result is deleted.
  - Errors go to `callback_failed`, always with a 200 response.
- **`/cancel` (`index.ts:657-697`).** It reads `replicate_prediction_id` only. Without a token or an id it returns `{canceled:false}`. Otherwise it calls `POST …/predictions/{id}/cancel`. It writes nothing to the DB, because the Worker has already flipped the row (`src/lib/services/cancel.handler.ts:132-137`).
- **`/reap`** is provider-neutral. It calls `sweepAbandonedSourcesGlobally` (`photo-job.service.ts:495-545`), which flips stale queued/processing jobs to `failed`/`abandoned` and never reads the prediction id.
- **Shared app modules imported by Deno:** `src/lib/services/bread.ts`, `replicate-webhook.ts` and `photo-job.service.ts` (`index.ts:25-45`).

**Provider-neutral today:**

- bearer auth;
- `jsonResponse` and the admin client;
- the status helpers (`getJobById`, `claimJobForProcessing`, `markJobSucceeded`, `markJobFailed`, `deleteJobResult`);
- `readBodyCapped`, though its error strings name Replicate;
- the result-path convention and upload;
- `resultExtensionFromContentType`;
- `signSourceWithRetry`;
- Sentry scrub;
- `/reap`.

**Replicate-specific:**

- `REPLICATE_PREDICTIONS_URL` and the burst-retry module (`replicate-create.ts`);
- `cancelReplicatePrediction`;
- `BREAD_*` and `buildBreadInput`;
- `verifyReplicateSignature`, `isWebhookTimestampFresh`, `mapPredictionToOutcome` and `isAllowedOutputUrl`;
- `classifyStartFailure`, which assumes 429 means nothing was created;
- the 3600 s source TTL, `assertHttpsCallback` and the `webhook` body fields;
- the whole `/callback` route;
- env vars `REPLICATE_API_TOKEN`, `REPLICATE_WEBHOOK_SIGNING_SECRET`, `ALLOW_WEBHOOKLESS_PREDICTION` and `E2E_ALLOWED_OUTPUT_ORIGIN`;
- error code `replicate_failed` (`index.ts:547`).

### Database (`supabase/migrations/`)

- **Provider- or Bread-specific columns in `jobs`:**
  - `replicate_prediction_id` (`20260528120000_create_jobs_table.sql:36`);
  - `model_version`, written only with the prediction id (`20260621120000_add_model_version_to_jobs.sql:14`; `photo-job.service.ts:263-273`);
  - `gamma` and `strength` (`20260628190000_add_bread_params_to_jobs.sql:15-16`);
  - `path_id text not null default 'bread' references cloud_paths(id)`;
  - `est_cost_usd numeric(10,4) not null default 0.0011` (`20261127120000…:129-132`).
- **`jobs` constraints.** No CHECK ties `status` to the prediction id. RLS: authenticated users may SELECT their own rows only, INSERT is revoked (`20260621185226_restrict_jobs_insert_to_service_role.sql:5-6`), and there are no UPDATE or DELETE policies. Realtime uses replica identity full (`20260528120000…:136-137`).
- **`cloud_paths`** (`20261127120000…:74-91`):
  - Columns: id slug `^[a-z0-9-]{1,32}$`, `label`, `enabled`, `is_active`, nullable caps and budgets, `est_cost_usd`, `revision` (`20261203113101_cloud_policy_revisions.sql:6`).
  - Exactly one active path: a unique partial index on `(is_active) where is_active` (`:94`).
  - No provider or kind column.
  - Seed row `('bread','Bread (Replicate)',…,0.0011)` (`:113-114`).
  - `service_role` has SELECT and UPDATE only (`:120-123`), so a new path arrives "with its own migration and code" (`:73`).
- **`admit_cloud_job(p_job_id, p_user_id, p_source_path, p_gamma, p_strength, p_path_id, p_env_cap) returns text`** (`20261127120000…:163-289`).
  - Returns `paused` before taking the lock, then takes `pg_advisory_xact_lock(20260828140191)` (`:203`).
  - Resolves the active and enabled path. A non-null `p_path_id` that differs from it returns `no_path` (`:216-219`).
  - Runs one aggregate scan with the counted predicate at `:237`, then checks caps and budgets in order.
  - Inserts with the path's `est_cost_usd`.
  - Execute is granted to `service_role` only.
  - The Bread parameters are positional arguments, so a provider with other parameters changes the signature.
- **`read_cloud_usage()`** (`:378-437`) repeats the predicate at `:399`.
- **The enqueue trigger.** `jobs_enqueue_webhook` fires AFTER INSERT WHEN `status='queued'` (`20260531120000_jobs_enqueue_webhook.sql:51-55`). Its current body reads Vault and calls `net.http_post(url := fn_url || '/start', headers := Bearer, body := {jobId})` with no timeout (`20260608120000_jobs_webhook_vault.sql:26-50`). The body carries no `path_id`.
- **Reaper.** pg_cron `reaper-hourly` calls `/reap` with `timeout_milliseconds := 30000` (`20260614130000_reaper_schedule.sql:26-75`). The comment at `:14-17` records that `/start` "returns fast" under the 2 s default.

### App side (`src/`)

- **Create-job route** (`src/pages/api/enhance/cloud/create-job.ts:17-34` → `cloud-create-job.handler.ts:146-220`):
  - auth, then zod (`photo-job.schema.ts:23-37`: optional Bread `gamma` 1.0–1.5 and `strength` 0–0.2);
  - the env kill-switch;
  - the stale-job sweep;
  - `createPhotoJob`, which calls the RPC with `p_path_id: null`;
  - rejection mapping (`:112-119`).
  - The app never picks a path.
- **Types** (`src/types.ts`).
  - `PhotoJob` (`:16-34`) has `replicate_prediction_id`, `model_version`, `gamma` and `strength`, but **not `path_id` or `est_cost_usd`**.
  - `MarkJobSucceededCommand.replicatePredictionId?` (`:95-99`) and `RecordJobPredictionCommand` (`:102-112`) are named for Replicate.
  - `CloudPathAdmin` (`:160-173`) has no provider field.
- **Engine and UI.**
  - `EngineId = "local" | "cloud"` (`src/lib/engines/types.ts:10`).
  - `BreadParams` (`:48-60`) is the only cloud parameter shape. It flows through `auto-params.ts:24-27,142-151`, `param-panel-helpers.ts:32,43-44`, `EnhanceWorkspace.tsx:44-47,101-104,186,439,527`, `useCloudSubmit.ts` and `cloud-upload.client.ts:40-46`.
  - The 1536 px cap disclosure is Bread's (`result-scaling.ts:4-36`).
  - No user-facing string names Bread or Replicate, but the copy assumes this model: cold-boot hints, the 1536 px cap, and the RGBA error matched as a substring (`cloud-job-decisions.ts:21-35`).
- **Cancel.** The Worker flips the row owner-scoped, then calls the Edge `/cancel` with a 5 s timeout (`cancel.handler.ts:59-95,141-155`).
- **Admin panel.**
  - `/admin/cloud` reads `cloud_settings`, `cloud_paths` and `read_cloud_usage` (`cloud-admin.handler.ts:103-138`).
  - `PUT /api/admin/cloud-paths` calls `update_cloud_path` (`:285-321`).
  - It cannot create paths and has no provider notion.
- **Sentry scrub** covers `whsec_` and `r8_` only (`src/lib/observability/sentry-scrub.ts:30-39`), and the Edge Function keeps its own copy. An OpenAI key (`sk-…`) would not be redacted. This matters for the delivery change, which is where the key arrives.

### Tests

- **E2E (Playwright).**
  - `tests/e2e/helpers/replicate-stub.ts` signs svix callbacks (`:35-55`), builds Replicate payloads (`:58-68`), and flips rows to processing with a `pred_…` id and `BREAD_VERSION` (`:100-112`).
  - `north-star-cloud-result.spec.ts:12-34,171-207` and `chroma-postpass-on.spec.ts` need the DB webhook **unwired**, then complete the job through a signed `/callback?jobId=`. The output URL is served by a fixture server on port 8787, allowed through `E2E_ALLOWED_OUTPUT_ORIGIN`.
  - `cloud-stall-surfaces-timeout.spec.ts` and `cloud-upload-orientation.spec.ts` rely on the webhook being unwired.
- **Integration.** `tests/jobs.rls.test.ts`:
  - `seedJobs` sets `replicate_prediction_id` (`:326`);
  - the counted predicate on usage (`:719-746`) and on admission (`:1196-1218`);
  - `recordJobPrediction` concurrency (`:644-700`);
  - a temporary second path (`:1118-1172`);
  - `no_path` with `pathId: "gpt-image"` (`:902-916`);
  - panel usage equal to admission (`:1909-1943`).
- **Unit (Vitest).**
  - `tests/replicate-webhook.test.ts`;
  - `tests/replicate-stub.helpers.test.ts`;
  - `tests/bread.test.ts`;
  - `tests/photo-job-helpers.test.ts:126-223`, which pins the `.is("replicate_prediction_id", null)` guard and `replicate_failed`;
  - `tests/cloud-create-job.handler.test.ts` and `tests/photo-job.service.test.ts`, which pin `p_path_id: null`.
- **Deno.** Only `replicate-create.test.ts`, `source-sign.test.ts` and `sentry-scrub.test.ts`, with `fetch` and `sleep` injected (`replicate-create.ts:53-62`). No route handler is tested, because `index.ts` runs `Sentry.init` and `Deno.serve` at top level (AGENTS.md, "Edge Function (Deno) tests").

## Code References

- `supabase/functions/enhance/index.ts:260-407` — `/start`, the only path that calls a provider.
- `supabase/functions/enhance/index.ts:451-623` — `/callback`, the only completion path.
- `supabase/functions/enhance/index.ts:576-590` — the provider-neutral result upload and `markJobSucceeded`.
- `supabase/functions/enhance/index.ts:657-697` — `/cancel`, which only knows Replicate.
- `supabase/functions/enhance/index.ts:699-718` — the router.
- `supabase/functions/enhance/replicate-create.ts:28-108` — create with burst retry, with an injectable `fetch` and `sleep`.
- `src/lib/services/replicate-webhook.ts:72-273` — signature, outcome mapping, start-failure classification and the SSRF allowlist.
- `src/lib/services/photo-job.service.ts:121-167` — `createPhotoJob` (`p_path_id: null` at `:138`).
- `src/lib/services/photo-job.service.ts:186-209` — `markJobSucceeded`, which nulls a prediction id that is not passed (`:192`).
- `src/lib/services/photo-job.service.ts:263-283` — `recordJobPrediction`.
- `supabase/migrations/20261127120000_cloud_paths_and_db_caps.sql:74-91,129-132,163-289,378-437` — paths, job columns, admission, usage.
- `supabase/migrations/20260828120000_atomic_cloud_daily_cap.sql:132-134` — the partial index that repeats the predicate.
- `supabase/migrations/20260608120000_jobs_webhook_vault.sql:26-50` — the enqueue call with no timeout.
- `src/components/hooks/useCloudJob.ts:99-102,229-290` — watchdogs, the Realtime subscription and the catch-up read.
- `src/types.ts:16-34,95-112,160-173` — job and admin types.
- `tests/e2e/helpers/replicate-stub.ts:35-112` — the E2E completion stub.

## Architecture Insights

- **Admission is already provider-neutral in shape.** One guarded write under an advisory lock, a per-path estimate and counts, and a path FK on the job. Only its "reached the provider" predicate and its Bread positional parameters are Replicate-specific. The cap model needs no redesign, only a neutral marker that all three predicate sites share.
- **The marker must be set before the billable call, or the call must leave a trace even when it fails.** Bread sets the marker after creation, and F7 accepted that window. For a synchronous provider that bills on the call (about $0.08 per GPT job against Bread's $0.0006), a failure after billing must still count, so the marker cannot depend on a successful response. The convention for this is "reserve before the call, settle after" (`context/archive/2026-11-26-cloud-ai-paths-admin/frame.md:55-60`).
- **Completion should move out of `/callback` into a shared step.** The tail of `/callback` (fetch the bytes, upload, `markJobSucceeded`, lost-race cleanup) is what any provider needs. The Replicate-specific head (signature, payload mapping, URL allowlist) is what varies. A synchronous provider would hand over bytes it already holds rather than a URL.
- **The 2 s trigger window decides the shape of the synchronous path.** The options visible in the code are:
  - (a) `/start` responds right away and continues in `EdgeRuntime.waitUntil`, within the 150 s Free wall clock, verified 2026-11-26 (frame `:95-107`);
  - (b) the trigger passes a longer `timeout_milliseconds` for some paths;
  - (c) a different entry point for synchronous providers.

  This research does not settle which one. It is an Open Question, and it needs an experiment.

- **The client is already neutral.** Realtime plus the catch-up read plus Storage-only result reads mean the browser needs no change for a new completion shape. Path choice, parameters and copy are outside this change.

## Historical Context (from prior changes)

- `context/archive/2026-11-26-cloud-ai-paths-admin/frame.md:40-41,88-107` — the coupling finding (STRONG). A failed GPT job "would never count even if billed". Supabase limits read 2026-11-26: 150 s wall clock on Free, `waitUntil` within the same limits, pg_net default 2000 ms. The prod organisation is on the Free plan.
- `context/archive/2026-11-26-cloud-ai-paths-admin/plan.md:7,60,62,299` — the seam and GPT are registered follow-ups. Who chooses the path is left to the GPT change.
- `context/archive/2026-11-26-cloud-ai-paths-admin/plan-brief.md:61` — "The GPT follow-up needs a provider-neutral marker and its own estimate."
- `context/archive/2026-11-26-cloud-ai-paths-admin/reviews/plan-review.md:111-124` (F7) — a failed job with no prediction id may still have reached Replicate. Bread accounting was kept and the ambiguity documented.
- `context/archive/2026-06-18-bread-chroma-postpass/research.md:62` — Edge CPU is 2 s per request, and `waitUntil` does not extend it. Async I/O is not counted against CPU (frame `:98`).
- `context/archive/2026-11-05-gpt-image-26-screen/evaluations/vendor-facts.md:21-22,31-34,50` — `v1/images/edits` supports `gpt-image-2.6-sunburst`; sizes are multiples of 16; the study used the synchronous edits endpoint.
- `context/foundation/roadmap.md:417` points to `context/changes/cloud-ai-paths-admin/frame.md`. That path is stale: the change is archived at `context/archive/2026-11-26-cloud-ai-paths-admin/`.

## Related Research

- `context/archive/2026-11-26-cloud-ai-paths-admin/frame.md` — the frame that split paths, caps and the seam into separate changes.
- `context/archive/2026-06-18-bread-chroma-postpass/research.md` — Edge Function CPU limits.

## Open Questions

1. **What does pg_net do to the called function when its 2 s timeout fires?** The frame records that the docs do not say. Supabase limits for `EdgeRuntime.waitUntil` (150 s wall clock on Free, async I/O not counted against the 2 s CPU) were read on 2026-11-26 and not re-fetched in this research. The behaviour of a `waitUntil` continuation after pg_net gives up needs an experiment: a local `supabase functions serve` run with a deliberately slow fake provider. A `/rune-spike cloud-ai-provider-seam` is the right tool if the plan picks option (a).
2. **Where does the "reached the provider" marker live?** A new neutral column (for example a provider request id or a `provider_called_at` timestamp written before the call), or a generalised rename of `replicate_prediction_id`? Either way, three predicate sites, the partial index, `recordJobPrediction`, `markJobSucceeded` and the integration tests move together. This is a design decision for `/rune-plan`.
3. **How does a path name its provider?** A `provider` column on `cloud_paths` (with a CHECK listing known providers), or a code-side map from path id to provider? `/start` must read `jobs.path_id` either way. Today the trigger sends only `jobId`, so `/start` reads the row anyway.
4. **Provider-specific parameters.** `gamma` and `strength` are positional in `admit_cloud_job` and typed columns on `jobs`. Does this change generalise them (for example a JSON params column), or leave them for the delivery change? Leaving them keeps this change smaller, but means a second signature change later.
5. **How is the seam tested end to end without a second real provider?** Options: a fake synchronous provider path behind a test-only seam (like `E2E_ALLOWED_OUTPUT_ORIGIN`), with the hard rule that it is never set in production; or Deno tests over an extracted, side-effect-free `/start` core with injected `fetch`. Today no route handler is tested at all.
6. **What happens to `/cancel` for a synchronous provider?** There is no remote job to cancel, so it is a no-op, but the Worker's warning text ("Replicate prediction was NOT stopped") would mislead.
