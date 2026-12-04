<!-- PLAN-REVIEW-REPORT -->

# Plan Review — Cloud AI Provider Seam

- **Plan**: [plan.md](../plan.md)
- **Mode**: Deep
- **Date**: 2026-12-03
- **Plan sha256**: 7a33ab45e433e7a0627ed595bd63bf51a61b66bd302b108e211a4c3763431258
- **Verdict**: REVISE
- **Findings**: 3 critical, 3 warnings, 1 observation

## Verdicts

| Dimension              | Verdict |
| ---------------------- | ------- |
| Requirement Definition | PASS    |
| End-State Alignment    | FAIL    |
| Lean Execution         | PASS    |
| Architectural Fitness  | WARNING |
| Blind Spots            | WARNING |
| Plan Completeness      | WARNING |

## Grounding

- Verified 15 existing paths, 8 proposed files, 6 manual surface paths, and all 21 Progress rows across the five phases. The brief and plan differ on when a job first uses quota and whether the admin panel shows the provider (F6 and F7).
- Local Supabase status, typecheck, lint, formatting, unit tests, and the documentation search matched their recorded exit status. The unit suite passed 582 tests. Lint reported 102 warnings and zero errors. The search returned the four expected documents. The local `waitUntil` probe, migration, and deployment are pending.
- The lesson ledger marks 31 of 41 entries as applicable to plan review. The upload-versus-webhook race, the atomic admission gate, and visible handling of optional integration failures inform the findings.
- The code trace covered a duplicate start, failures on either side of the marker write, a claim across UTC midnight, and a legacy write after the migration. The queued-to-processing guard gives one start ownership. A queued job reserves quota at admission. A failure before the marker releases it, and a failure after the marker retains it. The quota period follows `created_at`. An old Edge invocation can still attach a prediction ID after backfill while leaving the marker null (F4).

## Findings

### F1 — The probe can give a false GO

- **Severity**: ❌ CRITICAL
- **Impact**: 🔬 HIGH — the result determines the synchronous route design
- **Dimension**: End-State Alignment
- **Location**: Critical Implementation Details and Phases 1 and 3
- **Detail**: The timer probe answers 202 immediately. The planned route prepares the source and claims the job before answering. Signing can sleep five times for 750 ms while waiting for an upload, which alone exceeds pg_net's default 2 s deadline. A successful timer probe could miss that failure. [Plan](../plan.md#phase-1-waituntil-probe-under-a-pg_net-call) · [Source-signing retry](../../../../supabase/functions/enhance/source-sign.ts#L51) · [pg_net timeout](https://supabase.com/docs/guides/database/extensions/pg_net#http_post)
- **Fix**: Move synchronous source preparation and the guarded claim into the registered task, with the marker committed before the provider call. Require a recorded 202 and the corresponding durable write for each delay (10, 40 and 60 s), including the warm delayed-upload case. Gate Phase 2 on a recorded GO. This tests the timing contract but adds setup to the local probe. Confidence is high about the timing mismatch. The hosted runtime remains a follow-up check.
- **Decision**: FIXED — sync `/start` answers 202 after auth/parse/flag; signing, claim (marker), call and completion run in `waitUntil`; the probe mirrors that shape incl. the warm delayed-upload case and needs a 202 plus a durable write per case; Phase 2 is gated on a recorded GO; edited: Definitions, Critical Implementation Details, Phase 1, Phase 3, Testing Strategy, Plan Brief; reopened: none

### F2 — Cancellation loses an unattached prediction ID

- **Severity**: ❌ CRITICAL
- **Impact**: 🔎 MEDIUM — the cancellation contract must accept an ID when persistence fails
- **Dimension**: End-State Alignment
- **Location**: Phase 3 provider interface and start core
- **Detail**: Existing `/start` attempts to cancel the freshly returned Replicate ID when `recordJobPrediction` returns false or throws. The proposed `cancel(job)` receives a job whose row may have no ID. Its void return also leaves the route without the existing no-op disposition for missing token or ID. [Plan](../plan.md#phase-3-provider-registry-shared-completion-and-start-core) · [Existing start cleanup](../../../../supabase/functions/enhance/index.ts#L368) · [Existing cancel response](../../../../supabase/functions/enhance/index.ts#L678)
- **Fix**: Pass the returned ID explicitly to provider cleanup and keep the cancel route's no-op disposition. Add Deno cases for false and thrown attachment writes. This preserves current compensation with a small contract change. Confidence is high from the current call sequence. Remote cancellation remains best-effort.
- **Decision**: FIXED — `cancel(predictionId)` takes the returned id explicitly and returns a disposition; `/cancel` keeps its no-token/no-id `{canceled:false}`; Deno cases for false and thrown attachment; edited: Phase 3, Testing Strategy, Plan Brief; reopened: none

### F3 — Concurrent completion can delete the winning result

- **Severity**: ❌ CRITICAL
- **Impact**: 🔎 MEDIUM — completion needs storage ownership per attempt
- **Dimension**: End-State Alignment
- **Location**: Phase 3 shared completion and Deno tests
- **Detail**: Two callbacks can both see `processing` and upsert the same result key. The guarded database write picks one winner, but the losing callback can delete the object the winning row references. Phase 3 carries the existing race into the shared function. [Plan](../plan.md#phase-3-provider-registry-shared-completion-and-start-core) · [Current upload and cleanup](../../../../supabase/functions/enhance/index.ts#L576)
- **Fix**: Upload each attempt under a distinct key, persist the winning key, and delete only the losing attempt's object. Test overlapping completions and assert that the stored winning key remains readable. This can temporarily create a second object during overlap. Confidence is high because the client reads the stored path. The probe does not exercise overlapping callbacks.
- **Decision**: FIXED — per-attempt result key stored as `result_path`; a loser deletes only its own object; overlapping-completion test; consumers of the fixed name checked at planning (only `index.ts:577`); edited: Desired End State, Phase 2, Phase 3, Testing Strategy, Plan Brief; reopened: none

### F4 — Accounting can drift during rollout and rollback

- **Severity**: ⚠️ WARNING
- **Impact**: 🔎 MEDIUM — deployment order affects which failed jobs use quota
- **Dimension**: Blind Spots
- **Location**: Phases 2 and 5, and Migration Notes
- **Detail**: A prediction ID written by old Edge code after the one-time backfill leaves the neutral marker null. If that job later fails, the new rule drops its slot and estimated USD. Pausing admission leaves in-flight work able to finish. The proposed rollback similarly drops failed jobs that have only the new marker, and a fresh reset followed by seeding cannot exercise the historical backfill. [Plan](../plan.md#phase-5-production-rollout) · [Rollback](../plan.md#migration-notes) · [Legacy prediction writer](../../../../src/lib/services/photo-job.service.ts#L263)
- **Fix**: Under the production pause, verify that old in-flight writes have drained before switching the predicate. Preserve neutral-marker rows in rollback accounting. Seed the preceding schema, migrate, and compare admission and panel usage for job counts and estimated USD. List `db push --linked --dry-run` before the actual push. This keeps the migration compact but depends on a verified drain. Confidence is high in the mixed-version scenario. Production drain has not been measured.
- **Decision**: FIXED (owner chose the simpler variant over a measured drain) — predicate `status <> 'failed' or provider_called_at is not null or replicate_prediction_id is not null`, no backfill; rollback only under the pause with its residual effect stated; `db push --dry-run` and a before/after usage read-back added; edited: Definitions, Desired End State, Phase 2, Phase 5, Testing Strategy, Migration Notes, Plan Brief; reopened: none

### F5 — The browser regression test bypasses start

- **Severity**: ⚠️ WARNING
- **Impact**: 🏃 LOW — tighten the existing acceptance criterion
- **Dimension**: Plan Completeness
- **Location**: Phase 3 criterion 3.6
- **Detail**: The browser fixture sets `processing` and the prediction ID directly, then exercises the signed callback. Webhookless mode by itself leaves a prediction unable to complete through the app until a watchdog acts. [Browser fixture](../../../../tests/e2e/helpers/replicate-stub.ts#L100) · [Webhookless behavior](../../../../supabase/functions/enhance/index.ts#L337)
- **Fix**: Keep the current browser tests for completion and require criterion 3.6 to observe the real trigger, marker write, signed callback, and `succeeded`.
- **Decision**: FIXED — criterion 3.6 requires the real trigger, the marker write, a signed callback against the live row and `succeeded`; edited: Phase 3, Progress 3.6 title; reopened: none

### F6 — Provider metadata has incomplete consumers

- **Severity**: ⚠️ WARNING
- **Impact**: 🏃 LOW — align two contracts with their actual data paths
- **Dimension**: Architectural Fitness
- **Location**: Phase 2 shared types, Phase 3 completion, and the brief's decision table
- **Detail**: Phase 2 adds required `CloudPathAdmin.provider`, while the panel's projection omits it and casts the response. The brief says the field is visible in the panel. The sync provider also returns `modelVersion`, while neither its completion input nor the current success command carries it. [Panel projection](../../../../src/lib/services/cloud-admin.handler.ts#L104) · [Plan](../plan.md#phase-3-provider-registry-shared-completion-and-start-core) · [Success command](../../../../src/types.ts#L95)
- **Fix**: Wire fields through to their stated consumers or remove the unused fields and corresponding promises from the plan and brief.
- **Decision**: FIXED — `provider` is selected in the admin projection and shown read-only in `CloudAdminPanel.tsx` with a handler test; `modelVersion` removed from the sync variant (left to the delivery change); edited: Desired End State, Phase 2, Phase 3, Plan Brief; reopened: none

### F7 — The brief conflates reservation with retention after failure

- **Severity**: ℹ️ OBSERVATION
- **Impact**: 🏃 LOW — clarify the existing quota decision
- **Dimension**: Requirement Definition
- **Location**: Brief sections Desired End State and Key Decisions Made
- **Detail**: The brief says counting starts with claim and suggests that every attempt counts. The plan's SQL predicate counts a queued job at admission and retains its quota after failure once the claim sets the marker. It counts jobs and their estimated USD by admission time, in UTC. [Brief](../plan-brief.md#desired-end-state) · [Admission](../../../../supabase/migrations/20261127120000_cloud_paths_and_db_caps.sql#L221)
- **Fix**: State that admission reserves one slot and one estimate per job. A failure releases both only while the marker is absent.
- **Decision**: FIXED — the brief states that admission reserves one slot and one estimate per job and a failure releases both only while no marker is set; edited: Definitions, Plan Brief; reopened: none

## Re-review 1 (2026-12-03)

- **Mode**: Deep
- **Scope**: Whole plan and brief. The original report has a pre-triage hash and no post-triage hash. This round rechecks F1–F7 and the contracts affected by their edits.
- **Plan sha256**: 24ee3a5e4d96b813a573fc6a9e6602028d42574c74e0eeccc03d02e93efcc61c
- **Verdict**: REVISE
- **Findings**: 2 critical, 4 warnings, 1 observation
- **Closes**: F2. Phase 3 and the brief pass the returned prediction ID directly to cancellation on both attachment failures. Phase 3 also preserves the `/cancel` missing-token and missing-ID response and adds tests for a false return and a throw. [Provider contract](../plan.md#phase-3-provider-registry-shared-completion-and-start-core) · [Current compensation](../../../../supabase/functions/enhance/index.ts#L368)
- **Closes**: F3. Distinct attempt keys and the existing `processing` guard resolve the original two-completion collision. The winner stores its key and the confirmed loser can only remove its own. The proposed overlap test exercises this sequence. The storage prefix and uncertain write outcome are separate findings below. [Shared completion](../plan.md#phase-3-provider-registry-shared-completion-and-start-core) · [Guarded update](../../../../src/lib/services/photo-job.service.ts#L186)
- **Closes**: F5. Manual criterion 3.6 and its Progress row require the actual trigger, marker write, signed callback against the live row, and `succeeded` with the persisted result path. The signer option can supply a callback after a real prediction is attached. The browser fixture that directly seeds `processing` cannot supply the start evidence. [Criterion 3.6](../plan.md#phase-3-provider-registry-shared-completion-and-start-core) · [Callback fixture](../../../../tests/e2e/helpers/replicate-stub.ts#L93)
- **Closes**: F6. Phase 2 adds the provider to the SELECT, DTO, handler test and read-only display. The strict input schema, explicit save payload and unchanged RPC already keep the provider off the write path. Both initial load and post-save reload use the same SELECT. Phase 3 removes `modelVersion` from the sync result. The planned handler test should assert the projection itself because the current stub returns the full fixture regardless of selected columns. [Admin SELECT](../../../../src/lib/services/cloud-admin.handler.ts#L134) · [Write schema](../../../../src/lib/services/cloud-admin.handler.ts#L83) · [Form payload](../../../../src/components/admin/CloudAdminPanel.tsx#L384) · [Test stub](../../../../tests/cloud-admin.handler.test.ts#L77)
- **Closes**: F7. The plan definition and the brief's desired state now reserve one slot and one estimate at admission and describe the markers as retaining that reservation after failure. The success-summary shorthand still omits the other predicate branches (F14). [Definitions](../plan.md#definitions) · [Brief](../plan-brief.md#desired-end-state)
- **Open**: F1 → F8. Source retry and claim now follow the acknowledgement. The probe still assumes the request is synchronous before the real route has enough information to choose that branch.
- **Open**: F4 → F10. The widened predicate with no backfill closes the forward compatibility gap. The rollback can still drop marker-only failures, and comparing two live usage totals does not isolate a migration effect.

### Verdicts

| Dimension              | Verdict |
| ---------------------- | ------- |
| Requirement Definition | PASS    |
| End-State Alignment    | FAIL    |
| Lean Execution         | PASS    |
| Architectural Fitness  | WARNING |
| Blind Spots            | WARNING |
| Plan Completeness      | WARNING |

### Grounding

- All five phase headings and 21 Progress rows match their criteria by phase, order and type. All five Manual rows are pending. The six acceptance surface paths exist or are explicitly planned. The brief covers the same five phases. F13 and F14 cover gaps in what the criteria and summary actually verify or promise.
- Rechecked six distinct recorded local checks. Supabase status, 582 unit tests, typecheck, lint (102 warnings, zero errors), formatting, and the documentation search (the same four files) matched their recorded exit status. The probe, migrations, browser checks and production rollout remain unverified. Read the 31 of 41 lesson entries applicable to plan review.
- Checked an independent six-row fixture against both predicates with an in-memory SQL query. A queued job reserves its estimate. An unmarked pre-claim failure releases it. A failed legacy row with an ID counts once, one without an ID stays excluded, and a failed row with both markers counts once. A failed row marked after midnight with no ID counts in the month but follows its pre-midnight admission day. That row is the only one the two predicates treat differently. An empty window has zero counted rows and SQL coalesces the sum to zero. A duplicate start cannot reserve a second slot or win a second claim on the same row. Its failure path needs the guard in F12. [Admission clock and aggregate](../../../../supabase/migrations/20261127120000_cloud_paths_and_db_caps.sql#L201) · [Usage aggregate](../../../../supabase/migrations/20261127120000_cloud_paths_and_db_caps.sql#L393) · [Claim](../../../../src/lib/services/photo-job.service.ts#L229)

### F8 — `/start` cannot choose `waitUntil` before it knows the provider

- **Severity**: ❌ CRITICAL
- **Impact**: 🔬 HIGH — the decision changes the trigger or Edge request contract
- **Dimension**: End-State Alignment
- **Location**: Critical Implementation Details, Phases 1 and 3, and brief Architecture / Approach (F1)
- **Detail**: The authenticated trigger sends only `{jobId}`. Phase 3 says `CloudProvider.mode` selects the HTTP behavior, but the sync branch defers loading the job and its provider until after it has already chosen 202. The current async behavior awaits creation and attachment before returning 200. Always acknowledging early changes that behavior, and a mode lookup before responding puts work on the 2 s path. The Phase 1 probe has its mode hardwired, so it can record GO without exercising the missing decision. [Trigger body](../../../../supabase/migrations/20260608120000_jobs_webhook_vault.sql#L41) · [Current async response](../../../../supabase/functions/enhance/index.ts#L368) · [Start contract](../plan.md#phase-3-provider-registry-shared-completion-and-start-core) · [pg_net timeout](https://supabase.com/docs/guides/database/extensions/pg_net#http_post)
- **Fix A ⭐ Recommended**: Make a bounded job/provider lookup the explicit step before branching, and make the probe exercise that lookup before the 202 with the same trigger body. Strength is the existing trigger contract and database source of truth. Tradeoff is spending part of the 2 s budget on the lookup. Confidence is high that this resolves dispatch. The probe still needs to measure the lookup and acknowledgement together.
- **Fix B**: Put a trusted dispatch discriminator in the authenticated trigger body, with a mixed-version contract and verification against the loaded job before any claim or charge. Strength is immediate mode selection without a database read on the response path. Tradeoff is a trigger contract change and rollout handling for older payloads. Confidence is high that the route can branch on explicit input. The plan still needs to decide how the trigger derives it.
- **Decision**: FIXED — Fix A: one bounded read of the job joined to its path's provider before branching; async keeps today's await-and-200; the probe performs the same read before its 202; edited: Definitions, Critical Implementation Details, Phase 1, Phase 3, Testing Strategy, Plan Brief; reopened: none

### F9 — The result key must start with the owner's ID

- **Severity**: ❌ CRITICAL
- **Impact**: 🏃 LOW — clarify the bucket-relative object key
- **Dimension**: End-State Alignment
- **Location**: Phase 3 shared completion and criterion 3.6
- **Detail**: Phase 3 calls `photos/{user}/{job}/result.{attemptId}.{ext}` the key and says to persist that key. The current upload selects the `photos` bucket separately. If `photos/` is included literally in the object name, the service-role upload and the guarded success write can both succeed. The browser then requests a signed URL from the `photos` bucket with a first folder of `photos`, which violates the owner read policy. Checking only the row's terminal status and path can miss the broken result. [Current upload](../../../../supabase/functions/enhance/index.ts#L576) · [Owner read policy](../../../../supabase/migrations/20260528120100_create_photos_storage.sql#L46) · [Browser signed read](../../../../src/components/hooks/useCloudJob.ts#L326)
- **Fix**: Specify bucket `photos` and object key `{user_id}/{job_id}/result.{attemptId}.{ext}` separately. Persist the bucket-relative key and require 3.6 to open the result as the owner.
- **Decision**: FIXED — bucket `photos` and bucket-relative key `{user_id}/{job_id}/result.{attemptId}.{ext}` stated separately; Deno case and 3.6 require the result to open as the owner; edited: Phase 3, Plan Brief; reopened: 3.6

### F10 — An admission pause does not freeze usage or make rollback lossless

- **Severity**: ⚠️ WARNING
- **Impact**: 🔎 MEDIUM — rollback and read-back can misstate available quota
- **Dimension**: Blind Spots
- **Location**: Phase 5 step 4, Migration Notes, and Phase 2 verification (F4)
- **Detail**: With the same rows and UTC window, adding an all-NULL marker leaves totals identical. An old Edge invocation attaching a prediction ID after the migration is covered by the retained ID clause. Phase 5's claim that live counts and USD “must not move” is stronger. `read_cloud_usage` computes a fresh UTC window on each call, and existing queued or processing rows can transition while admission is paused. The rollback note also infers that no job is claimed during the pause. The cap and DB pause guard inserts, while `/start` and the claim guard use the pipeline flag and `status = queued`. A queued job that starts after the pause and fails after a new-code claim without an ID loses its slot and estimated USD if the old SQL is restored. This can understate usage when Cloud reopens. [Usage clock](../../../../supabase/migrations/20261127120000_cloud_paths_and_db_caps.sql#L378) · [Admission pause](../../../../supabase/migrations/20261127120000_cloud_paths_and_db_caps.sql#L195) · [Edge flag](../../../../supabase/functions/enhance/index.ts#L283) · [Rollback note](../plan.md#migration-notes)
- **Fix**: Keep the additive schema and widened accounting when rolling back Worker/Edge code. Compare both predicates on a fixed set of rows and UTC window, and cover a legacy prediction-ID write after migration in Phase 2. Strength is preserving cost history without a backfill or a drain. Tradeoff is retaining the compatible SQL during a code rollback. Confidence is high from the unchanged signatures and current query. Production row activity has not been measured.
- **Decision**: FIXED — rollback reverts code only and keeps the widened SQL; the read-back compares both predicates on one fixed row set and UTC window; Phase 2 tests an old-code id write after migration and the predicate comparison; edited: Phase 2, Phase 5, Migration Notes; reopened: none

### F11 — A thrown success write leaves result ownership uncertain

- **Severity**: ⚠️ WARNING
- **Impact**: 🔎 MEDIUM — cleanup can break a succeeded row or leave an orphan
- **Dimension**: Blind Spots
- **Location**: Phase 3 shared completion and Deno tests
- **Detail**: The `processing` guard gives one confirmed winner. A false result can safely clean up that attempt's object. A throw after upload does not prove the write lost. For example, the update can commit before the client loses its response. Copying today's callback catch into the shared helper would then delete the key stored by that same attempt. Omitting cleanup for every thrown write leaves unreferenced objects on confirmed failures, and the reaper only sweeps source keys. The new tests cover false and upload failure but omit both outcomes of a thrown success write. [Success update](../../../../src/lib/services/photo-job.service.ts#L186) · [Current throw cleanup](../../../../supabase/functions/enhance/index.ts#L596) · [Reaper path filter](../../../../supabase/migrations/20260614120000_reaper_stale_source_paths.sql#L34)
- **Fix**: Define a read-back on an uncertain success write. Preserve the object if the row references it, remove it only once the write is known to have lost or failed, and retain and log the key when the outcome remains unknown. Test a commit followed by a lost response and a confirmed noncommit. Strength is preserving a readable result under an ambiguous write. Tradeoff is a read on the exceptional path and possible cleanup later. Confidence is high in the distinction between false and throw. Network-failure frequency is unknown.
- **Decision**: FIXED — a thrown success write reads the row back: own key referenced → keep, otherwise delete, read-back failure → keep and log; Deno cases for both outcomes; edited: Phase 3, Testing Strategy, Plan Brief; reopened: none

### F12 — A pre-claim failure can cancel another start's work

- **Severity**: ⚠️ WARNING
- **Impact**: 🔎 MEDIUM — the new background path needs a state-specific failure write
- **Dimension**: Blind Spots
- **Location**: Critical Implementation Details and Phase 3 start core
- **Detail**: Two background tasks can both load the same queued row. One signs the source, wins the claim and calls the provider. The other's signing or lookup then throws. The proposed catch calls `markJobFailed`, whose guard also matches `processing`, so the second task can fail the first task's row and delete its source. The provider call can still cost quota and its result will lose the success guard. The planned lost-claim test covers two attempts reaching the claim. It does not exercise a pre-claim error after the competing claim. The same broad failure helper exists in today's awaited route, and the proposal extends its use to the new background path. [Start contract](../plan.md#phase-3-provider-registry-shared-completion-and-start-core) · [Claim guard](../../../../src/lib/services/photo-job.service.ts#L238) · [Failure guard](../../../../src/lib/services/photo-job.service.ts#L295)
- **Fix**: Use a queued-only guarded failure write for pre-claim errors and a processing-only write after confirmed claim ownership. Test a duplicate that fails preparation while its peer owns the claim. Strength is keeping claimed work alive without moving the billable marker ahead of preparation. Tradeoff is making expected state explicit at the failure-write boundary. Confidence is high from the current guards. Ambiguous claim responses still need an explicit disposition.
- **Decision**: FIXED — queued-only failure write before the claim, processing-only after it; Deno case with a duplicate failing preparation while its peer owns the claim; edited: Critical Implementation Details, Phase 3, Testing Strategy, Plan Brief; reopened: none

### F13 — Progress can certify less than the phase promises

- **Severity**: ⚠️ WARNING
- **Impact**: 🏃 LOW — align two acceptance surfaces with the work they certify
- **Dimension**: Plan Completeness
- **Location**: Manual 3.6 and 5.2, and Phase 5 rollout steps
- **Detail**: The Progress rows parse and map to the criteria. Criterion 3.6 accepts the real trigger and marker write, but its explicit checked surface covers only `supabase/functions/enhance`. A later change to the trigger SQL or the shared claim helper could leave that acceptance current. Phase 5 step 6 requires a successful deploy, while 5.1 covers applying the migration and 5.2 covers only the read-back and pause. Both rows can pass before a deploy result exists. [Manual 3.6](../plan.md#phase-3-provider-registry-shared-completion-and-start-core) · [Phase 5](../plan.md#phase-5-production-rollout) · [Acceptance surface rules](../../../../.agents/skills/rune-plan-review/references/progress-format.md#acceptance-revision)
- **Fix**: Include the trigger and claim helper in 3.6's checked surface. Add a deploy-success criterion and Progress row tied to the dated rollout record. Keep existing Progress IDs and titles stable.
- **Decision**: FIXED — 3.6's surface adds the trigger migration and `photo-job.service.ts`; new Manual 5.3 for the deploy result; existing IDs and titles unchanged; edited: Phase 3, Phase 5, Progress; reopened: 3.6

### F14 — The brief and documentation phase shorten the counting rule

- **Severity**: ℹ️ OBSERVATION
- **Impact**: 🏃 LOW — use the same predicate wherever it is summarized
- **Dimension**: Plan Completeness
- **Location**: Brief Success Criteria, plan Overview and Phase 4, and Progress 4.1
- **Detail**: The brief's architecture paragraph gives the correct three-clause predicate, but its final success summary says all three SQL sites count by `provider_called_at`. That summary can lead a reader to expect legacy failed rows with a prediction ID to be excluded. Phase 4 similarly asks documents to say `provider_called_at` and 4.1 can be read as removing the ID from the rule entirely. The day and month remain keyed to `created_at` in UTC. [Brief success summary](../plan-brief.md#success-criteria-summary) · [Phase 4](../plan.md#phase-4-correct-every-pointer-to-the-predicate) · [Quota windows](../../../../supabase/migrations/20261127120000_cloud_paths_and_db_caps.sql#L201)
- **Fix**: Spell out the three-clause rule and UTC admission windows in the summary and clarify in the 4.1 criterion that documents must stop presenting the ID as the sole failure-retention marker. Keep the existing Progress row title.
- **Decision**: FIXED — the three-clause rule and UTC admission windows are spelled out in the brief summary and Phase 4; criterion 4.1 now targets presenting the id as the sole retention marker (row title unchanged); edited: Phase 4, Plan Brief; reopened: none

## Re-review 2 (2026-12-04)

- **Mode**: Deep
- **Scope**: Whole plan and brief. Round 1 records the edited sections and the pre-triage hash. It has no post-triage hash. The current plan matches the owner-provided hash. Rechecked open F1 and F4 and the edits for F8–F14.
- **Plan sha256**: e3f16bb78953d7142b832a25c91f8c10a317722993d9f883f571686ef1f67c86
- **Verdict**: REVISE
- **Findings**: 2 critical, 2 warnings
- **Closes**: F4. The nullable marker and retained legacy ID clause preserve accounting for existing rows and old Edge writes during rollout. The migration dry run stays in the sequence. A code-only rollback preserves the widened predicate for rows already written by new code. [Phase 2](../plan.md#phase-2-neutral-marker-and-provider-column) · [Rollout](../plan.md#phase-5-production-rollout) · [Migration notes](../plan.md#migration-notes)
- **Closes**: F9. The plan and brief separate bucket `photos` from `{user_id}/{job_id}/result.{attemptId}.{ext}` and persist the bucket-relative key. The browser already signs that exact persisted path in `photos`, and the first segment matches the owner required by RLS. Criterion 3.6 now requires opening the result as the owner. [Completion contract](../plan.md#phase-3-provider-registry-shared-completion-and-start-core) · [Browser read](../../../../src/components/hooks/useCloudJob.ts#L326) · [Storage policy](../../../../supabase/migrations/20260528120100_create_photos_storage.sql#L46)
- **Closes**: F10. The pre-deploy equality check compares both predicates against one row set and UTC window in a single SQL query. Phase 2 explicitly tests the expected marker-only delta and an old-code prediction ID written after migration. Code rollback keeps both additive columns and the two functions and index on the widened predicate. [Integration cases](../plan.md#phase-2-neutral-marker-and-provider-column) · [Rollout read-back](../plan.md#phase-5-production-rollout) · [Rollback](../plan.md#migration-notes)
- **Closes**: F12. The queued-only failure write is tied to pre-claim work, and the processing-only write requires a confirmed claim. The claim guard picks one winner, and the planned duplicate-preparation test requires its row and source to survive. Apply the status filter in the failure UPDATE and keep source deletion conditional on a returned row, as in the existing helper. [Start contract](../plan.md#phase-3-provider-registry-shared-completion-and-start-core) · [Claim helper](../../../../src/lib/services/photo-job.service.ts#L229) · [Failure helper](../../../../src/lib/services/photo-job.service.ts#L295)
- **Closes**: F13. The declared 3.6 surface now includes the trigger migration and shared claim helper. Manual 5.3 requires evidence of the deploy job for the merge commit and maps to the dated rollout record. The original gaps close. F18 covers the additional owner-browser verification introduced by F9. [Criteria and Progress](../plan.md#progress) · [Deploy job](../../../../.github/workflows/ci.yml#L538)
- **Closes**: F14. The brief summary and Phase 4 spell out all three clauses and anchor the UTC windows to `created_at`. The 4.1 criterion targets descriptions that treat the prediction ID as the sole failure-retention marker. The reviewed Progress title stays stable and maps to that criterion. [Brief summary](../plan-brief.md#success-criteria-summary) · [Phase 4](../plan.md#phase-4-correct-every-pointer-to-the-predicate)
- **Open**: F1 → F15, F16. Signing and claiming are after the acknowledgement, but the revised probe needs schema work gated on its own GO. Its implicit local timeout also allows a 202 past the stated 2 s limit.
- **Open**: F8 → F15, F16. Phase 3 has a viable dispatch order. Phase 1 cannot yet exercise that lookup as written, and the plan and brief still give conflicting instructions about when it happens.
- **Open**: F11 → F17. A read-back of a terminal row has a safe disposition. The plan still leaves a nonterminal read-back unresolved and has no result for an uncertain completion.

### Verdicts

| Dimension              | Verdict |
| ---------------------- | ------- |
| Requirement Definition | PASS    |
| End-State Alignment    | FAIL    |
| Lean Execution         | PASS    |
| Architectural Fitness  | PASS    |
| Blind Spots            | WARNING |
| Plan Completeness      | WARNING |

### Grounding

- All five phases and 22 Progress rows map to their criteria. There are 16 Automated and six Manual rows, all pending. The acceptance script resolves 3.6 to its three declared paths and 5.3 to the rollout record. All seven distinct surface paths exist or are planned outputs. The brief covers the same phases, with the dispatch-order drift in F16.
- The six distinct recorded local checks matched their exit statuses. Supabase status, typecheck, lint (102 warnings, zero errors), formatting and the documentation search passed. The unit suite passed 582 tests. The same 31 of 41 lesson blocks apply at the unchanged repository revision. The probe, migrations, E2E and production rollout await implementation.
- Read-only local Postgres catalog checks confirmed both `service_role` SELECT grants, the absence of `cloud_paths.provider`, and the installed `pg_net` timeout default. An independent six-row SQL fixture with equal estimates, a legacy ID, a queued reservation, an unmarked failure, both markers and two marker-only failures across the UTC day boundary gave old/new counts of 2/3 for the day, 3/5 for the month and 0/0 for an empty window. The estimate delta was exactly the marker-only rows in each window. A duplicate delivery uses the same reservation, and only the confirmed claim winner is allowed to call the provider. [Existing UTC windows](../../../../supabase/migrations/20261127120000_cloud_paths_and_db_caps.sql#L201) · [Claim guard](../../../../src/lib/services/photo-job.service.ts#L229)

### F15 — The probe depends on the migration it gates

- **Severity**: ❌ CRITICAL
- **Impact**: 🔎 MEDIUM — the first phase needs a runnable local schema fixture
- **Dimension**: End-State Alignment
- **Location**: Phase 1 probe and GO gate, Phase 2 migration (F1, F8)
- **Detail**: The probe now must read `jobs` joined to `cloud_paths.provider` before sending 202. The local catalog confirms the foreign-key relationship and grants already exist but the provider column is absent. Phase 2 adds it and is blocked on the probe's GO. The Phase 1 command therefore cannot execute the exact lookup on the baseline schema. The same probe also needs to accept the trigger's shared bearer under the same auth arrangement as `enhance`. The current `verify_jwt = false` is scoped to `enhance`, and the probe serve command specifies no equivalent. [Phase 1 contract](../plan.md#phase-1-waituntil-probe-under-a-pg_net-call) · [Phase 2 schema](../plan.md#phase-2-neutral-marker-and-provider-column) · [Existing relationship](../../../../supabase/migrations/20261127120000_cloud_paths_and_db_caps.sql#L125) · [Edge auth config](../../../../supabase/config.toml#L379)
- **Fix**: Specify a disposable Phase 1 local fixture with the proposed provider column, a seeded job/path and the same joined Data API read through the service role. Serve the probe with the same shared-bearer check and a probe-scoped JWT setting. Remove the fixture after recording evidence and keep the Phase 2 migration gated. Strength is measuring the actual query and request path before changing the tracked schema. Tradeoff is local setup and cleanup. Confidence is high from the catalog check. Local timing still needs the probe.
- **Decision**: FIXED (owner, 2026-12-04, "Wszystkie jak proponuję"). Variant: no schema fixture — the probe runs the same `jobs` ⇄ `cloud_paths` join through the service-role Data API with the same 1500 ms abort but selects an existing path column, since only the selected column differs; a probe-scoped `[functions.waituntil-probe] verify_jwt = false` entry is added and removed with the probe, which checks the shared bearer as `enhance` does. Edited: plan.md Phase 1 §1 (probe, config.toml entry, runner), Implementation Note; Phase 2 stays gated on GO.

### F16 — A local 202 can arrive after the 2 s target

- **Severity**: ❌ CRITICAL
- **Impact**: 🔎 MEDIUM — the probe needs an explicit timing threshold and a consistent request contract
- **Dimension**: End-State Alignment
- **Location**: Current State Analysis, Critical Implementation Details, Phases 1 and 3, and brief Key Decisions and Architecture (F1, F8)
- **Detail**: The previous review treated the documented 2 s default as deployed fact. The running local extension is `pg_net` 0.20.4, and `pg_get_function_arguments` reports `timeout_milliseconds integer DEFAULT 5000`. The trigger omits the argument and the proposed runner does likewise. `net._http_response` has status, timeout flag and a response timestamp, but no request duration. A 3 s lookup followed by a 202 and a durable write can satisfy the stated GO rule while missing the 2 s target. The target production signature remains unverified. Phase 3 correctly chooses mode after one read, but Critical Implementation Details still places provider lookup inside `waitUntil`, and the brief says both “right after auth” and “load the job” again inside the task. The read's abort deadline and timeout disposition are unspecified. [Trigger call](../../../../supabase/migrations/20260608120000_jobs_webhook_vault.sql#L41) · [Probe criteria](../plan.md#phase-1-waituntil-probe-under-a-pg_net-call) · [Brief decisions](../plan-brief.md#key-decisions-made) · [Upstream pg_net SQL](https://github.com/supabase/pg_net/blob/master/sql/pg_net.sql) · [Supabase guide](https://supabase.com/docs/guides/database/extensions/pg_net#http_post)
- **Fix**: Give the joined read one shared abort budget with headroom inside the agreed response target, define the timeout path before any claim, and make all route descriptions reuse that one lookup. Run the probe with an explicit 2000 ms timeout and correlate the successful response and durable write to the same request. Record the installed default and include a deliberately slow lookup that fails the gate. Strength is a local GO that actually enforces the stated target while retaining the trigger payload. Tradeoff is a deliberate timeout override in the probe, whose difference from production needs documenting. Confidence is high from the catalog and response schema. The hosted default and timing are still unverified. [Supabase query abort](https://supabase.com/docs/reference/javascript/using-modifiers-abortsignal)
- **Decision**: FIXED (owner, 2026-12-04). The runner passes `timeout_milliseconds => 2000`, records the installed default, correlates the 202 and the durable write by request id and a per-call marker, and a slow-lookup control (`delayLookupMs` ≥ 2500) must time out or the verdict is NO-GO. `/start`'s one bounded read aborts at 1500 ms; on timeout or error: no claim, one best-effort queued-only `start_failed` write, 503; the `waitUntil` task reuses the row. Edited: plan.md Overview, Current State ("trigger window" bullet), Critical Implementation Details (claim ordering, sync answer), Phase 1 §1–§2 and criterion 1.3 text, Phase 3 start-core test list; plan-brief.md What & Why, Key Decisions, Architecture, Phases table, Success Criteria.

### F17 — A nonterminal read-back leaves completion unresolved

- **Severity**: ⚠️ WARNING
- **Impact**: 🔎 MEDIUM — the helper needs to preserve an object that a late commit could reference
- **Dimension**: Blind Spots
- **Location**: Phase 3 completion contract and Deno tests (F11)
- **Detail**: After a transport error on the guarded success write, an immediate read can succeed while the row is still `processing` with a null path. An in-flight write might still commit, so this state does not prove a failed write. The plan defines the action for its own key, a terminal row with a different or absent key, and a failed read-back. It omits a successful read of a still-processing row and a missing row. The proposed test says to delete when the write did not commit, and the helper promises only `succeeded` or `row_already_terminal`. Neither tells the caller what to do when the write is still indeterminate. The existing callback catch deletes its uploaded path on a throw, so extracting the helper requires an explicit instruction to avoid that cleanup on an unknown result. [Completion contract and tests](../plan.md#phase-3-provider-registry-shared-completion-and-start-core) · [Guarded write and row lookup](../../../../src/lib/services/photo-job.service.ts#L186) · [Existing catch](../../../../supabase/functions/enhance/index.ts#L596)
- **Fix**: Define a disposition for an indeterminate completion and use it in both callers. Report success if the row references the attempt key, delete only on definitive loss, and retain and log the key on a nonterminal result or any other unresolved read-back. Test a read of `processing` followed by a late commit, plus a terminal loss. Strength is preserving a still-possible winning result. Tradeoff is manual cleanup for unresolved keys. Confidence is high from the difference between the conditional UPDATE's response and a later SELECT. Transport-error frequency remains unmeasured.
- **Decision**: FIXED (owner, 2026-12-04). `completeJobWithResult` returns `succeeded`, `row_already_terminal` or `indeterminate`; it deletes only on a definitive loss; a still-`processing`, missing or failed read-back keeps the object and logs the key; the `/callback` catch that deletes the uploaded path is removed when the tail moves into the helper, and neither caller deletes on `indeterminate` or an exception. Tests add the `processing`-then-late-commit case. Edited: plan.md Phase 3 §2 contract and complete.test.ts cases; plan-brief.md Architecture.

### F18 — The 3.6 surface omits the new owner-read check

- **Severity**: ⚠️ WARNING
- **Impact**: 🏃 LOW — track the browser and policy paths that the revised criterion accepts
- **Dimension**: Plan Completeness
- **Location**: Manual 3.6 checked surface
- **Detail**: The amended criterion requires the browser to open the result as the job owner. Its declared surface covers Edge, the kickoff trigger and the claim helper. The signed URL is minted by `useCloudJob`, and permission is enforced by the Storage policy. A change to either reader can leave the saved acceptance current even though the requirement it certified has changed. [Criterion 3.6](../plan.md#phase-3-provider-registry-shared-completion-and-start-core) · [Browser reader](../../../../src/components/hooks/useCloudJob.ts#L326) · [Storage policy](../../../../supabase/migrations/20260528120100_create_photos_storage.sql#L46)
- **Fix**: Add `src/components/hooks/useCloudJob.ts` and the Storage policy migration surface to 3.6, keeping its Progress ID and title. Include the migrations directory if acceptance should track new policy migrations that supersede the existing file.
- **Decision**: FIXED (owner, 2026-12-04). 3.6 surface adds `src/components/hooks/useCloudJob.ts` and `supabase/migrations/20260528120100_create_photos_storage.sql`; Progress ID and title unchanged. Edited: plan.md Phase 3 Manual criterion.
