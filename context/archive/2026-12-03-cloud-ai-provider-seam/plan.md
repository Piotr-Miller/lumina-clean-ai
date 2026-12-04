# Cloud AI Provider Seam Implementation Plan

## Overview

Put a provider interface behind the Edge Function's `/start` so that a Cloud AI path runs whichever provider its `cloud_paths` row names. Replace the Replicate-only "reached the provider" marker in the counted-job predicate with a neutral one, written before any billable call. Add a synchronous completion path that answers the pg_net trigger within a 2 s target through `EdgeRuntime.waitUntil`.

Bread on Replicate stays the only real provider. Cloud stays paused. GPT-Image-2.6 Sunburst is the next change, and it plugs into this seam.

## Current State Analysis

Source: `context/changes/cloud-ai-provider-seam/research.md` (2026-12-03, HEAD 43b75d2), with every load-bearing line re-read.

- **The pipeline is Bread on Replicate from end to end, and nothing reads the path** (origin: code).
  - `/start` always builds a Bread prediction (`supabase/functions/enhance/index.ts:328-344`).
  - The Edge Function never reads `jobs.path_id`.
  - The app passes `p_path_id: null` (`src/lib/services/photo-job.service.ts:137-138`).
  - `cloud_paths` has no provider column (`supabase/migrations/20261127120000_cloud_paths_and_db_caps.sql:74-91`).
- **The marker is `replicate_prediction_id`, in three live SQL sites** (origin: code).
  - `admit_cloud_job` (`20261127120000…:237`).
  - `read_cloud_usage` (`:399`).
  - The partial index `jobs_billable_created_at_idx` (`20260828120000_atomic_cloud_daily_cap.sql:132-134`).
  - `tests/jobs.rls.test.ts:1909-1943` asserts that usage equals admission.
- **The marker is written after the provider call.** `recordJobPrediction` runs after `createPredictionWithBurstRetry` (`index.ts:353-379`). A job that fails after Replicate has created a prediction may therefore go uncounted (predecessor F7).
- **`markJobSucceeded` nulls a prediction id it is not given.** It writes `replicate_prediction_id: cmd.replicatePredictionId ?? null` (`photo-job.service.ts:192`).
- **The claim happens just before the provider call.** `claimJobForProcessing` (queued → processing, `photo-job.service.ts:238-253`) runs after source signing and the callback check, immediately before `createPredictionWithBurstRetry` (`index.ts:346-355`). Failures that release a slot today, such as the upload race and a missing source, happen before the claim.
- **`/callback` is the only completion path** (`index.ts:451-623`).
  - Its tail is provider-neutral: upload to `photos/{user}/{job}/result.{ext}`, then `markJobSucceeded`, then delete the result if the race was lost (`index.ts:576-594`).
  - Its head is Replicate-specific: svix signature, payload mapping, and an SSRF allowlist of `*.replicate.delivery`.
- **The trigger window is the pg_net default, and it differs by install.** The trigger calls `net.http_post(fn_url||'/start', …, {jobId})` with no `timeout_milliseconds` (`20260608120000_jobs_webhook_vault.sql:41-46`). The Supabase guide documents a 2000 ms default; the local `pg_net` 0.20.4 reports `timeout_milliseconds integer DEFAULT 5000` (re-review 2, F16). The hosted default is unverified. The plan therefore treats **2 s as the response target** for every install, not as a measured limit. `net._http_response` records the status, a timeout flag and a timestamp, but no request duration. Every route awaits all of its work. `EdgeRuntime.waitUntil` is used nowhere, and its type is declared in `node_modules/@supabase/functions-js/src/edge-runtime.d.ts:126`.
- **The client needs no change.** It uses a Realtime UPDATE subscription, a catch-up read on SUBSCRIBED, and reads the result from Storage only (`src/components/hooks/useCloudJob.ts:229-290`). Its watchdogs are 30 s for queued and 300 s for processing (`:99-102`).
- **Edge routes have no tests.** `index.ts` runs `Sentry.init` and `Deno.serve` at the top level, so only extracted modules are tested (`replicate-create.test.ts`, `source-sign.test.ts`, `sentry-scrub.test.ts`). Deno is **not installed** on the planning machine; CI installs it (`.github/workflows/ci.yml:69-71`).
- **Production rollout.** CI deploys the Worker and the `enhance` function on merge but **not** migrations. Migrations reach `luminaclean-prod` through `npx supabase db push --linked` before the merge (`context/foundation/production-config.md` §7, `:200-236`).

### Carried from predecessor

| Item                                                                                                                         | Source (path + finding)                                                                              | Disposition                                                      | Addressed in |
| ---------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- | ------------ |
| A failed job with no prediction id may still have reached Replicate. Bread accounting was kept and the ambiguity documented. | `context/archive/2026-11-26-cloud-ai-paths-admin/reviews/plan-review.md` F7 (FIXED by documentation) | carried forward — the neutral marker set at claim closes the gap | Phase 2      |
| Provider-neutral "reached the provider" marker for the GPT path                                                              | `context/archive/2026-11-26-cloud-ai-paths-admin/plan-brief.md:61`, `plan.md:60`                     | carried forward                                                  | Phase 2      |
| Provider seam as a registered follow-up                                                                                      | `context/archive/2026-11-26-cloud-ai-paths-admin/plan.md:299`                                        | carried forward — this change                                    | Phases 1–4   |
| Who chooses the path; the GPT USD estimate                                                                                   | `context/archive/2026-11-26-cloud-ai-paths-admin/plan.md:62`                                         | carried forward to the Sunburst delivery change                  | —            |

All other findings in the predecessor's five review reports are FIXED. It has no `follow-ups/`.

## Definitions

| Term                 | Decided meaning                                                                                                                                                                                                                                                                                                                                                                                                     | Origin                                     | On degenerate data                                                                                                                                                                                                        | Verified by      |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- |
| counted job          | A job that uses quota: `status <> 'failed'` **or** `provider_called_at is not null` **or** `replicate_prediction_id is not null` (review F4: the legacy id keeps counting, so old code and old rows never drift). The same predicate appears in admission, usage and the partial index. Admission reserves one slot and one estimate per job; a failure releases both only while neither marker is set (review F7). | user (2026-12-03, "Liczy się")             | A job claimed for a provider call counts even if the call then fails: timeout, 5xx, a dropped connection or a Bread 429. A job that fails before the claim releases its slot: upload race, missing source, missing token. | 2.1, 2.2         |
| reached the provider | `jobs.provider_called_at` is set. It is written atomically with the queued → processing claim, which is the step immediately before the first billable call.                                                                                                                                                                                                                                                        | user (2026-12-03, "Nowa kolumna czasu")    | No backfill (F4): legacy rows with a prediction id count through the id clause; an old Edge invocation writing an id during rollout counts the same way. Legacy failed rows without an id stay uncounted, as today.       | 2.1, 2.2         |
| provider             | The backend that runs a path, named by `cloud_paths.provider`. Today only `replicate` is allowed.                                                                                                                                                                                                                                                                                                                   | user (2026-12-03, "Kolumna w cloud_paths") | A path row whose provider is missing from the Edge registry fails the job with `start_failed` and a message naming the provider. It is never skipped silently.                                                            | 2.1, 3.1         |
| synchronous provider | A provider whose call returns the result bytes. `/start` authenticates, parses, does one bounded read of the job and its path's provider to choose the mode (review F8), then answers 202; source preparation, the claim (with the marker), the call and completion all run inside `EdgeRuntime.waitUntil` (review F1).                                                                                             | user (2026-12-03, "waitUntil w /start")    | A call that outlives the 150 s wall clock leaves the job `processing`. The client watchdog (300 s) and `/reap` already terminalise it. It still counts, because the marker is set.                                        | 1.x (probe), 3.1 |

Ledger: 4 terms checked, 1 was open (counted job on a failed synchronous call), now decided.

## Desired End State

- `cloud_paths.provider` exists. `bread` has `replicate`.
- `jobs.provider_called_at` exists and is set by every claim. No backfill: the predicate also keeps the legacy `replicate_prediction_id` clause (review F4).
- `admit_cloud_job` and `read_cloud_usage` use the neutral predicate, and the partial index matches it. The `admit_cloud_job` signature and return type are **unchanged**, so the deployed Worker keeps working across the migration.
- `/start` reads the job's path, resolves the provider through a registry, and runs either an async provider (Replicate: await create, record the id, answer, then complete via `/callback`) or a sync provider (answer 202 at once; prepare the source, claim, call and complete in `waitUntil`).
- Both completion routes share one module: upload under a per-attempt key, then a guarded success that stores that key, then deletion of the losing attempt's own object only (review F3).
- `/admin/cloud` shows each path's provider read-only (review F6).
- `markJobSucceeded` no longer nulls an existing prediction id.
- Deno tests cover the start core and the shared completion with injected fakes.
- A local probe has recorded `waitUntil` running under a pg_net-triggered call.
- Bread behaves exactly as before in the existing Vitest, integration and E2E suites, apart from the intended counting change: a claimed Bread job that fails, including on a 429, now counts.

### Key Discoveries

- Making the claim write the marker keeps "before the billable call" atomic with no extra round trip: `photo-job.service.ts:238-253`, `index.ts:346-355`.
- The tail of `/callback` (`index.ts:576-594`) is the shared completion step. A sync provider passes bytes it already holds; Replicate passes bytes fetched from its URL.
- `service_role` has SELECT on `cloud_paths` (`20261127120000…:120-123`), so the Edge admin client can read `provider`.
- CI serves and deploys only `enhance` by name (`ci.yml:396`, `:595`), so a probe function under `supabase/functions/` is neither served in CI nor deployed.

## What We're NOT Doing

- **No GPT-Image-2.6 Sunburst provider.** No OpenAI key, parameters, estimate, path row or moderation handling. That is the delivery change.
- **No choice of path by the user or the app.** `p_path_id` stays `null`; the database's active path decides.
- **No change to Bread parameters.** `gamma` and `strength` stay typed columns and positional `admit_cloud_job` arguments (assumed without asking; Sunburst may generalise them).
- **No new E2E spec, and no fake provider in production code or in the `provider` CHECK** (user, 2026-12-03: "Deno core + eksperyment"). End-to-end proof of the sync path from trigger to browser moves to the delivery change.
- **No hosted verification of `waitUntil`.** Production runs only Bread, which stays awaited. The delivery change verifies `waitUntil` on the hosted runtime.
- **No change to `/cancel` behaviour for Replicate.** For a sync provider it stays a no-op that logs the true reason.
- **No `sk-…` pattern in the Sentry scrub.** The key arrives with the delivery change, and the pattern goes with it.
- **No unpausing of Cloud.**

## Implementation Approach

Prove the one unknown first and for free (Phase 1). Then change the data contract (Phase 2), which is backward compatible with the deployed Worker and Edge Function because the signature is unchanged and the new column has a default path for old code. Then restructure the Edge Function behind a tested, side-effect-free core (Phase 3). Correct every document that restates the predicate (Phase 4), following the lesson "Writing a fact into its canonical home leaves every pointer to it stale". Roll out in the documented order (Phase 5).

## Critical Implementation Details

- **Ordering of the claim and the marker.** `provider_called_at` must be set in the **same UPDATE** as `status = 'processing'`. A separate write would reopen the F7 window. Everything that may fail without billing (the provider lookup, source signing, `assertHttpsCallback`, token presence) stays **before** the claim. The lookup runs once, before the response, for both modes; for a sync provider the rest runs inside the `waitUntil` task, still before the claim.
- **A sync `/start` answers within the trigger window.** After auth, body parse and the pipeline flag, `/start` does **one** bounded read of the job joined to its path's `provider` (review F8: the trigger sends only `{jobId}`, so the mode cannot be known without it). The read carries an abort deadline of **1500 ms** (`AbortSignal` on the Data API query), leaving headroom inside the 2 s target (re-review 2, F16). On timeout or read error nothing is claimed: `/start` makes one best-effort queued-only failure write (`start_failed`, no marker, so the reservation is released) and answers 503; if that write fails too, the row stays `queued` and the client's 30 s queued watchdog terminalises it through `/api/enhance/cloud/timeout` while the page is open, as for any early `/start` crash today. The `waitUntil` task reuses the row from this read and never looks the provider up again. Async providers then continue exactly as today (await, answer 200). Sync providers register the `waitUntil` task and return 202. Source signing can retry for ~3.75 s (`source-sign.ts:21-22,51-67`), so it must not run before the response (review F1). The task signs the source, claims (setting the marker), calls the provider and completes. Errors inside the task cannot reach the HTTP response: the task must catch everything, send it to Sentry, write the failure, and `await Sentry.flush`.
- **Failure writes are state-specific (review F12).** A failure before this attempt has won the claim uses a **queued-only** guarded write. After a confirmed claim it uses a **processing-only** write. A duplicate start that fails preparation while its peer owns the claim therefore cannot fail the peer's job or delete its source. Today's `markJobFailed` matches both states, so the pre-claim path needs its own guard (a new helper, or an explicit expected-status argument). Once the claim has succeeded, an unhandled rejection would leave the row `processing` until a watchdog fires.
- **Rollout order.** Edge `/start` reads `cloud_paths.provider`, and the claim writes `provider_called_at`. The migration must therefore be applied to production **before** the merge deploys the function, as in `production-config.md` §7. The old function keeps working on the migrated schema, because both new columns have defaults or are nullable.

## Phase 1: `waitUntil` probe under a pg_net call

### Overview

Settle research Open Question 1 locally and for free. Can a function that a pg_net `net.http_post` triggers with an explicit 2000 ms timeout answer within it and finish a 40–60 s task inside `EdgeRuntime.waitUntil`? This is a go/no-go gate for the synchronous design.

### Changes Required:

#### 1. Probe function and runner

**Files**:

- `supabase/functions/waituntil-probe/index.ts`: mirrors the planned sync `/start` shape (review F1). Before answering it performs the same bounded read as the real route — the same `jobs` ⇄ `cloud_paths` join through the service-role Data API client, from the same `{jobId}` body, with the same 1500 ms abort — so the probe measures the lookup and the 202 together (review F8). Because `cloud_paths.provider` only arrives in Phase 2, which this probe gates, the probe selects existing columns of the joined path (for example `cloud_paths.key`): the query shape, join and grants are identical, only the selected column differs (re-review 2, F15). It authenticates the trigger's shared bearer exactly as `enhance` does. An optional `delayLookupMs` in the body sleeps before the read, to stage the slow-lookup case. It then answers 202. In `EdgeRuntime.waitUntil` it first signs a storage object through `signSourceWithRetry` (so the warm delayed-upload case can be staged by uploading the object a few seconds after the call), then sleeps for the requested seconds, then writes a row to a probe table or a storage object through the service-role client. It logs each step.
- `supabase/config.toml`: a probe-scoped `[functions.waituntil-probe]` entry with `verify_jwt = false`, mirroring `enhance`'s entry, so the shared bearer reaches the probe's own check (re-review 2, F15). Removed together with the probe.
- `scripts/spikes/waituntil-probe.sql`: calls the probe through `net.http_post` with the trigger's URL, headers and `{jobId}` body, but with an explicit `timeout_milliseconds => 2000`, so a response slower than the target fails locally whatever the installed default (re-review 2, F16). It first records the installed default (`pg_get_function_arguments` for `net.http_post`). It reads `net._http_response` for the returned request id, and correlates the durable write to the same request through a per-call marker passed in the body.

**Intent**: reproduce the production trigger shape with a fake slow provider, and observe whether the background task completes after pg_net has stopped waiting.

**Contract**: the probe is local-only. It is never deployed, because CI deploys `enhance` by name, and it is deleted at the end of the phase. Only its record stays.

#### 2. Evidence record

**File**: `context/changes/cloud-ai-provider-seam/evaluations/waituntil-probe.md`

**Intent**: record, for each delay (10 s, 40 s, 60 s) and for the warm delayed-upload case: the commands, the 202 recorded in `net._http_response` for that request id without a timeout under the explicit 2000 ms limit, whether the durable write carrying the same per-call marker landed, the installed `pg_net` version and default timeout, the local edge-runtime version, and the verdict: GO only when every case has both the 202 and the matching write, otherwise NO-GO with the observed failure. A control case with `delayLookupMs` ≥ 2500 must show a timeout in `net._http_response`; if it does not, the gate does not enforce the target and the verdict is NO-GO until fixed. The record notes that the explicit 2000 ms is a probe override of the trigger's default (re-review 2, F16).

**Contract**: Phase 2 starts only after a recorded GO (review F1). On NO-GO, stop and return to `/rune-plan` with the evidence. The alternatives already weighed are a longer `timeout_milliseconds` and a separate entry point.

### Success Criteria:

#### Automated Verification:

- Local stack is up: `npx supabase status` — at planning: exit 0
- Probe function type-checks: `deno check supabase/functions/waituntil-probe/index.ts` — not run: needs Phase 1 output (Deno must be installed locally first)
- Probe runs at 10 s, 40 s and 60 s plus the warm delayed-upload case, each with a recorded 202 and a durable write: each with a 202 under the explicit 2000 ms timeout and a write correlated to the same request, plus a slow-lookup control that times out (re-review 2, F16): `npx supabase functions serve waituntil-probe` plus `psql … -f scripts/spikes/waituntil-probe.sql` — artifact: `context/changes/cloud-ai-provider-seam/evaluations/waituntil-probe.md` — not run: writes (local DB)

#### Manual Verification:

- The owner reads the probe record and accepts the GO/NO-GO verdict — surface: context/changes/cloud-ai-provider-seam/evaluations/waituntil-probe.md

**Implementation Note**: delete `supabase/functions/waituntil-probe/` and its `config.toml` entry in this phase's commit, after the record is written. Keep the SQL runner under `scripts/spikes/`. No tracked schema changes in this phase (re-review 2, F15).

---

## Phase 2: Neutral marker and provider column

### Overview

Change the data contract: the provider identity on paths, the neutral marker on jobs, the predicate at all three sites, and the service helpers that write them.

### Changes Required:

#### 1. Migration

**File**: `supabase/migrations/<timestamp>_provider_seam_marker.sql` (name in the `YYYYMMDDHHmmss_short_description.sql` format)

**Intent**: add the provider and the marker, and switch every counted-job site to the widened predicate in one transaction.

**Contract**:

- `cloud_paths.provider text not null default 'replicate' check (provider in ('replicate'))`.
- `jobs.provider_called_at timestamptz null`. No backfill (review F4).
- `admit_cloud_job` and `read_cloud_usage` are re-created with `create or replace`, with the **same signatures, return types, grants and lock key**. The only change is the predicate: `status <> 'failed' or provider_called_at is not null or replicate_prediction_id is not null`.
- `jobs_billable_created_at_idx` is dropped and re-created with the same predicate.
- Grants on `cloud_paths` are unchanged (service_role SELECT and UPDATE). The panel does not edit `provider`. `update_cloud_path` is untouched.

#### 2. Service helpers and types

**Files**:

- `src/lib/services/photo-job.service.ts`: `claimJobForProcessing` sets `provider_called_at` in its UPDATE. `markJobSucceeded` writes `replicate_prediction_id` only when given one, and never nulls it; it already persists `result_path`, which now carries the per-attempt key (Phase 3, review F3).
- `src/lib/services/cloud-admin.handler.ts`, `src/components/admin/CloudAdminPanel.tsx`: the path projection selects `provider`, and the panel shows it read-only next to the label (review F6).
- `src/types.ts`: `PhotoJob` gains `path_id`, `est_cost_usd` and `provider_called_at`. `CloudPathAdmin` gains `provider`.

**Intent**: write the marker atomically with the claim, and stop success from erasing provider metadata.

**Contract**: same helper signatures and return values. The update payloads change.

#### 3. Tests

**Files**:

- `tests/jobs.rls.test.ts`:
  - The predicate cases (`:719-746`, `:1196-1218`) are keyed on `provider_called_at`.
  - New cases:
    - a claimed job that fails counts;
    - a job that fails before the claim releases its slot;
    - a legacy failed row with an id and no marker still counts (the id clause);
    - an old-code write of a prediction id onto a migrated row (no marker) that then fails still counts (review F10);
    - on one fixed set of rows and one fixed UTC window, the old and new predicates agree except on a failed row with only the new marker (review F10);
    - panel usage equals admission;
    - `provider` defaults to `replicate`, and a value outside the CHECK is rejected.
  - `seedJobs` (`:310-335`) can set the marker.
- `tests/photo-job-helpers.test.ts`: the claim payload includes `provider_called_at`, and the `markJobSucceeded` payload omits `replicate_prediction_id` when none is given.
- `tests/cloud-admin.handler.test.ts`: the projection includes `provider`.

**Intent**: pin the decided definition of "counted job" on degenerate rows.

### Success Criteria:

#### Automated Verification:

- Migration applies cleanly on a fresh local stack: `npx supabase db reset` — not run: writes
- Integration suite passes, including the new counted-job cases: `npx vitest run tests/jobs.rls.test.ts` — not run: writes (local DB)
- Unit tests pass: `npm run test:unit` — at planning: exit 0
- Types check: `npm run typecheck` — at planning: exit 0
- Lint passes: `npm run lint` — at planning: exit 0

#### Manual Verification:

- The owner confirms that a claimed Bread job that fails on a Replicate 429 now counts, as decided — surface: supabase/migrations, src/lib/services/photo-job.service.ts

---

## Phase 3: Provider registry, shared completion and start core

### Overview

Restructure `/start`, `/callback` and `/cancel` behind a provider registry and a side-effect-free core that Deno can test. Bread moves behind the `replicate` provider without changing its behaviour.

### Changes Required:

#### 1. Provider interface and Replicate provider

**File**: `supabase/functions/enhance/providers.ts`

**Intent**: one place that maps a provider id to how it starts a job.

**Contract** (other modules depend on this shape):

```ts
type ProviderStart =
  | { kind: "async"; predictionId: string; modelVersion: string } // completes via /callback
  | { kind: "sync"; bytes: Uint8Array; contentType: string | null }; // modelVersion left to the delivery change (review F6)

interface CloudProvider {
  id: string; // matches cloud_paths.provider
  mode: "async" | "sync"; // decides whether /start awaits or uses waitUntil
  start(job: PhotoJob, deps: ProviderDeps): Promise<ProviderStart>;
  // The id is passed explicitly: /start's compensation must cancel a prediction whose id never reached the row (review F2).
  cancel?(predictionId: string, deps: ProviderDeps): Promise<"canceled" | "no_token">;
}
```

The `replicate` provider wraps today's Bread body, `createPredictionWithBurstRetry`, `classifyStartFailure` and `cancelReplicatePrediction`. Network calls go through injected `fetch` and `sleep`, as in `replicate-create.ts`.

(owner decision 2026-12-04) The interface gains an optional pre-claim hook, because a provider's own checks (Replicate: token present, HTTPS callback) must run before the claim yet are provider-specific: `prepare?(job, deps): Promise<P>` runs before the claim, and `start(job, deps, prepared: P)` receives its result. A `prepare` failure uses the queued-only failure write and releases the slot. The Sunburst provider implements the same hook for its key.

#### 2. Shared completion

**File**: `supabase/functions/enhance/complete.ts`

**Intent**: the provider-neutral tail of `/callback`, for both modes.

**Contract**: `completeJobWithResult(deps, job, { bytes, contentType, sourceUrlForExt?, replicatePredictionId? })`. It uploads to bucket `photos` under the bucket-relative object key `{user_id}/{job_id}/result.{attemptId}.{ext}` (review F3; `attemptId` is a fresh random id; review F9: the key must **not** start with `photos/`, or the owner read policy rejects the browser's signed read). It calls `markJobSucceeded` with that same bucket-relative key as `result_path`. When the write returns false, the row is already terminal and it deletes **only its own** object. When the write **throws** (review F11), the outcome is uncertain: it reads the row back. If `result_path` equals its key, the write committed: the object stays and the result is `succeeded`. Only a **definitive loss** — the row is terminal with another or no key — deletes its own object (`row_already_terminal`). Every other read-back (the row is still `processing`, the row is missing, or the read-back fails) is **indeterminate** (re-review 2, F17): an in-flight write may still commit, so the object stays and the key and job id are logged to Sentry for manual cleanup. A losing concurrent completion therefore never removes the winner's result. It returns `succeeded`, `row_already_terminal` or `indeterminate`. Neither caller deletes the object on `indeterminate` or on an exception from the helper: the existing `/callback` catch that deletes its uploaded path (`index.ts:596`) is removed when the tail moves into the helper, and the sync task's failure write is the processing-only write, which cannot overwrite a row that a late commit made `succeeded`. Checked at planning: the only producer of the fixed name is `index.ts:577` (plus the doc comment at `replicate-webhook.ts:217`, to update); the reaper matches `%/source.%` only, the client reads `result_path`, and the tests that use `result.jpg` pass it as data.

#### 3. Start core

**File**: `supabase/functions/enhance/start-core.ts`

**Intent**: the body of `/start` with every side effect injected, so tests can drive it.

**Contract**:

- Steps in order: one bounded read of the job and its path's provider (review F8); skip when not queued; resolve the provider (unknown → `start_failed` naming the provider, through the queued-only failure write); branch on `mode`. Inside each branch: the pre-claim checks, then the claim, which sets the marker. Pre-claim failures use the queued-only write; post-claim failures the processing-only write (review F12).
- **async**: await `start`, record the prediction, return 200. If recording returns false or throws, call `provider.cancel(returnedPredictionId)` with the id from `start`, as today's `/start` does (review F2).
- **sync**: after the bounded read, register a `waitUntil` task and return 202. The task signs the source, claims (marker), runs `start`, then `completeJobWithResult`; on any error it calls Sentry, the state-specific failure write and flush (reviews F1, F12).
- The error classification for Replicate is kept: 429 → `provider_rate_limited`.

#### 4. Thin routes

**File**: `supabase/functions/enhance/index.ts`

**Intent**: routes become wiring.

**Contract**:

- `/start` builds deps (admin client, `EdgeRuntime.waitUntil`, real `fetch`, Sentry) and calls the core.
- `/callback` keeps its Replicate head and calls `completeJobWithResult`.
- `/cancel` keeps today's dispositions: no token or no stored prediction id → `{canceled:false}` (review F2). Otherwise it calls the job's provider `cancel(predictionId)`. A sync provider has no `cancel`: answer `{canceled:false}` and log that there is no remote job to stop.
- `/reap` is unchanged.

#### 5. Deno tests

**Files**:

- `supabase/functions/enhance/start-core.test.ts`. Cases:
  - async success records the id and returns 200;
  - async 429 is classified;
  - sync success completes in the task and returns 202 before the task ends;
  - a sync provider error marks the job failed and still counts, because it was claimed;
  - a lost claim race is skipped;
  - async: recording the prediction returns false → `cancel` receives the returned id; recording throws → the same (review F2);
  - sync: the response is 202 even when source signing is still retrying, and the claim happens inside the task (review F1);
  - the mode is chosen from the bounded read of the job's provider, and async still answers 200 after awaiting (review F8);
  - a duplicate start that fails preparation while its peer owns the claim leaves the peer's `processing` row and source untouched (review F12);
  - the bounded read times out at 1500 ms → no claim, one queued-only failure write, 503; the sync task never repeats the lookup (re-review 2, F16);
  - an unknown provider fails with a message naming it;
  - a not-queued job is skipped.
- `supabase/functions/enhance/complete.test.ts`. Cases: upload then success stores the per-attempt key; row already terminal deletes only its own key; two overlapping completions leave the winner's stored key readable (review F3); the stored key is bucket-relative and never starts with `photos/` (review F9); a thrown success write whose commit landed keeps the object, a thrown write followed by a terminal row with another key deletes it, and a failed read-back keeps it and logs the key (review F11); a thrown write whose read-back still shows `processing` returns `indeterminate` and keeps the object, and a later commit of that write leaves the stored key readable (re-review 2, F17); an upload error propagates and no caller deletes the object on it.

### Success Criteria:

#### Automated Verification:

- Deno type check over the function: `deno check --config supabase/functions/enhance/deno.json supabase/functions/enhance/` — not run: Deno not installed locally (CI runs it)
- Deno tests pass, including the new core and completion tests: `deno test --config supabase/functions/enhance/deno.json supabase/functions/enhance/` — not run: Deno not installed locally (CI runs it)
- Vitest suites unchanged and green: `npm run test:unit` — at planning: exit 0
- Bread regression in the browser on the stubbed pipeline: `npm run test:e2e` — not run: writes (local stack, build)
- Types and lint: `npm run typecheck && npm run lint` — at planning: exit 0

#### Manual Verification:

- A local Bread job runs through the real path end to end (review F5): the DB trigger fires `/start`, the claim writes `provider_called_at`, a signed callback (from Replicate over a public HTTPS tunnel, or the E2E stub's signer against the live row) completes it, the row reaches `succeeded` with the per-attempt bucket-relative `result_path`, and the result opens in the browser as the owner (review F9) — surface: supabase/functions/enhance, supabase/migrations/20260608120000_jobs_webhook_vault.sql, src/lib/services/photo-job.service.ts, src/components/hooks/useCloudJob.ts, supabase/migrations/20260528120100_create_photos_storage.sql

---

## Phase 4: Correct every pointer to the predicate

### Overview

Every live document that states the counted-job rule now gives the full three-clause rule — `status <> 'failed' or provider_called_at is not null or replicate_prediction_id is not null`, counted in UTC day and month windows keyed to admission time (`created_at`) — and none presents the prediction id as the sole marker that keeps a failed job counted (review F14). The roadmap's seam item is updated.

### Changes Required:

**Files**:

- `AGENTS.md`: the "Cloud AI cost protection" paragraph defines a counted job by the prediction id. State the new rule and the provider column.
- `idea-notes.md`: the cost-protection bullet, if it restates the predicate.
- `context/foundation/production-config.md`: the §-table row for `jobs_billable_created_at_idx` (`:152`) and the §7 rollout text, which gets a new dated entry for this migration.
- `context/foundation/roadmap.md`:
  - `:417`: the seam item is marked as being delivered by `cloud-ai-provider-seam`, and the stale `context/changes/cloud-ai-paths-admin/frame.md` pointer is fixed.
  - `:418`: the Sunburst item's prerequisite is satisfied once this change is archived.
- `context/foundation/cloud-live-smoke.md`: names `replicate_prediction_id`; reword wherever it describes counting (its Replicate-specific smoke steps stay).
- `README.md` and `FEATURES.md`: only if they restate the predicate. Grep first; leave them alone otherwise.

**Intent**: no document keeps asserting the old marker.

**Contract**: before editing, enumerate the pointers with `grep -rn "replicate_prediction_id\|prediction id\|counted job" --include='*.md' . --exclude-dir=node_modules --exclude-dir=archive --exclude-dir=.claude --exclude-dir=.agents --exclude-dir=cloud-ai-provider-seam`. List the hits in the commit message. Also run the wider sweep over code and the old wording, which the `.md`-only grep cannot reach: `git grep -n -i "pre-model\|reached the model\|reaching the model\|never invoked replicate\|counted-job\|prediction_id is null" -- src supabase/functions tests scripts context/foundation AGENTS.md idea-notes.md README.md FEATURES.md ':!supabase/migrations'`, and account for every hit in the commit message (owner decision 2026-12-04, impl review phase 2 F1; the code and test hits it found at `5a70052` were reworded during that triage).

### Success Criteria:

#### Automated Verification:

- Every live document that names `replicate_prediction_id` has been reviewed, and none still presents it as the sole marker that keeps a failed job counted (review F14): `grep -rln "replicate_prediction_id" --include='*.md' . --exclude-dir=node_modules --exclude-dir=archive --exclude-dir=.claude --exclude-dir=.agents --exclude-dir=cloud-ai-provider-seam` — at planning: exit 0, 4 files (AGENTS.md, cloud-live-smoke.md, production-config.md, roadmap.md). The command lists files rather than asserting absence, because Replicate-specific mentions legitimately remain; the commit message accounts for each hit.
- Formatting: `npm run format:check` — at planning: exit 0

#### Manual Verification:

- The owner reads the rewritten AGENTS.md paragraph — surface: AGENTS.md

---

## Phase 5: Production rollout

### Overview

Apply the migration to `luminaclean-prod` before the merge, following `production-config.md` §7, then merge so that CI deploys the Worker and `enhance`. Cloud stays paused throughout.

### Changes Required:

**File**: `context/foundation/production-config.md`

**Intent**: record what was applied, when, and the read-back.

**Contract**: a dated entry with the following steps.

1. Confirm the Worker still has `CLOUD_DAILY_CAP=0`.
2. Confirm the project link is `tebdkqpgjjypdethpezo`.
3. Run `npx supabase db push --linked --dry-run` and check that it lists only this migration (review F4); then run `npx supabase db push --linked`.
4. Read back: `bread.provider = 'replicate'`, the new predicate in `pg_get_functiondef` for `admit_cloud_job` and `read_cloud_usage` and in the index definition, `paused = true`, and — on one fixed set of rows and one fixed UTC window, captured in a single SQL query — that the old and new predicates give the same counts and USD (review F10: live `read_cloud_usage` recomputes its window on every call, so two live reads are not comparable).
5. Merge.
6. Confirm the `deploy` job succeeded.

### Success Criteria:

#### Automated Verification:

- (paid) Migration applied to production: `npx supabase db push --linked` — artifact: `context/foundation/production-config.md` (dated entry) — not run: external (production; owner's action)

#### Manual Verification:

- The owner confirms the read-back and that Cloud is still paused — surface: context/foundation/production-config.md
- The `deploy` job for the merge commit succeeded and the dated rollout record names its run — surface: context/foundation/production-config.md

---

## Testing Strategy

### Unit Tests

- Deno: the start core in async and sync mode, success and failure, the claim race, unknown provider, not-queued, the compensation cancel with the returned id (F2), the sync 202 before signing and claiming (F1), mode chosen from the bounded provider read (F8), and a duplicate failing preparation without touching its peer's claimed row (F12). Shared completion: per-attempt key, terminal row deleting only its own key, overlapping completions (F3), bucket-relative key (F9), both outcomes of a thrown success write (F11), upload error.
- Vitest: the service payloads (marker set at claim; no nulled id on success).

### Integration Tests

- `tests/jobs.rls.test.ts`:
  - claimed then failed → counted;
  - failed before the claim → not counted;
  - legacy failed row with an id and no marker still counts;
  - usage equals admission under the new predicate;
  - `provider` default and CHECK.

### E2E Tests

- No new spec. The existing `north-star-cloud-result` and `chroma-postpass-on` specs guard the Bread regression. An end-to-end check of the sync path belongs to the delivery change.

### Manual Testing Steps

1. Run the Phase 1 probe at 10 s, 40 s and 60 s plus the warm delayed-upload case, and read the record.
2. Run a local Bread job through the real trigger, and check it reaches `succeeded` with `provider_called_at` set.
3. Force a Bread start failure after the claim (for example a stubbed 429), and check the job is `failed` and counts in `/admin/cloud`.

## Performance Considerations

The partial index is re-created with the same shape and is still used by admission's daily and monthly windows. The sync path holds an Edge instance for up to the provider's latency (about 37 s p95 for GPT, later), inside the 150 s Free wall clock and not against the 2 s CPU budget, because async I/O does not count toward it.

## Migration Notes

- Backward compatible with the deployed Worker and Edge Function: same RPC signatures, nullable or defaulted columns.
- No backfill: the widened predicate keeps counting legacy rows and any id an old Edge invocation writes mid-rollout (review F4).
- Rollback reverts **code only** (Worker and Edge Function) and keeps the migration: the additive columns and the widened three-clause SQL stay (review F10). The old code works on the new schema (same RPC signatures; the old Edge writes the prediction id, which the retained id clause counts). Restoring the id-only predicate is not a rollback step, because a job claimed by new code that failed without an id would silently stop counting.

## References

- Research: `context/changes/cloud-ai-provider-seam/research.md`
- Predecessor: `context/archive/2026-11-26-cloud-ai-paths-admin/` (frame, plan, plan-review F7)
- Rollout recipe: `context/foundation/production-config.md` §7 (`:200-236`)
- Lessons applied:
  - "An admission gate that counts a set and then writes must be ONE guarded write";
  - "Writing a fact into its canonical home leaves every pointer to it stale";
  - "A best-effort integration that degrades silently…";
  - "Async fire-and-forget enqueue needs a client-side timeout backstop";
  - "An insert-triggered DB webhook can outrace the client's later upload".

## Progress

> Convention: `- [ ]` pending, `- [x]` done, `- [-]` not applicable (` — n/a: <reason>` required). Append ` — <commit sha>` when a step lands. A Manual row takes ` — accepted at <full sha>` when a human confirms it. Do not rename step titles. See `references/progress-format.md`.

### Phase 1: `waitUntil` probe under a pg_net call

#### Automated

- [x] 1.1 Local stack is up — de255ec
- [x] 1.2 Probe function type-checks — de255ec
- [x] 1.3 Probe runs at 10 s, 40 s and 60 s plus the warm delayed-upload case, each with a recorded 202 and a durable write — de255ec

#### Manual

- [x] 1.4 The owner reads the probe record and accepts the GO/NO-GO verdict — accepted at b312442e9cad1b19f4b087463ebcd250a03a583b

### Phase 2: Neutral marker and provider column

#### Automated

- [x] 2.1 Migration applies cleanly on a fresh local stack — 5a70052
- [x] 2.2 Integration suite passes, including the new counted-job cases — 5a70052
- [x] 2.3 Unit tests pass — 5a70052
- [x] 2.4 Types check — 5a70052
- [x] 2.5 Lint passes — 5a70052

#### Manual

- [x] 2.6 The owner confirms that a claimed Bread job that fails on a Replicate 429 now counts, as decided — accepted at b312442e9cad1b19f4b087463ebcd250a03a583b

### Phase 3: Provider registry, shared completion and start core

#### Automated

- [x] 3.1 Deno type check over the function — aebb42d
- [x] 3.2 Deno tests pass, including the new core and completion tests — aebb42d
- [x] 3.3 Vitest suites unchanged and green — aebb42d
- [x] 3.4 Bread regression in the browser on the stubbed pipeline — aebb42d
- [x] 3.5 Types and lint — aebb42d

#### Manual

- [x] 3.6 A local Bread job runs through the real path end to end — accepted at b312442e9cad1b19f4b087463ebcd250a03a583b

### Phase 4: Correct every pointer to the predicate

#### Automated

- [x] 4.1 Every live document that names `replicate_prediction_id` has been reviewed, and none still describes it as the counted-job marker — ad5fab3
- [x] 4.2 Formatting — ad5fab3

#### Manual

- [x] 4.3 The owner reads the rewritten AGENTS.md paragraph — accepted at b312442e9cad1b19f4b087463ebcd250a03a583b

### Phase 5: Production rollout

#### Automated

- [x] 5.1 Migration applied to production — 3bc9cc9

#### Manual

- [x] 5.2 The owner confirms the read-back and that Cloud is still paused — accepted at b312442e9cad1b19f4b087463ebcd250a03a583b
- [x] 5.3 The `deploy` job for the merge commit succeeded and the dated rollout record names its run — accepted at b312442e9cad1b19f4b087463ebcd250a03a583b
