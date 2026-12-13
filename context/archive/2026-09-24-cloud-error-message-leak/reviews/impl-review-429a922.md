<!-- IMPL-REVIEW-REPORT -->

# Implementation Review: Cloud error message leak

- **Plan**: `context/changes/cloud-error-message-leak/plan.md`
- **Scope**: full
- **Session**: fresh
- **Base**: `11bbce199892182488dee6ad6806fc4139c11538` (merge-base)
- **Head**: `429a92273f1f3118e20fed6b54907aa369063aa2`
- **Worktree**: included(`supabase/migrations/20261212120000_scrub_legacy_job_error_messages.sql`, `tests/jobs.rls.test.ts`)
- **Checks ran at**: `429a92273f1f3118e20fed6b54907aa369063aa2` plus the included worktree edits. Integration used a disposable Supabase project on separate ports.
- **Manual acceptance**: 0 of 4 confirmed — pending: 1.5, 2.9, 2.10, 3.5
- **Date**: 2026-12-12
- **Verdict**: NEEDS ATTENTION
- **Findings**: 0 critical, 2 warnings, 2 observations

## Verdicts

| Dimension           | Verdict |
| ------------------- | ------- |
| Plan Adherence      | WARNING |
| Scope Discipline    | PASS    |
| Safety & Quality    | WARNING |
| Architecture        | PASS    |
| Pattern Consistency | PASS    |
| Success Criteria    | PASS    |

## Findings

### F1 — Sentry deduplicates failures from separate jobs

- **Severity**: ⚠️ WARNING
- **Impact**: 🔎 MEDIUM — real tradeoff; pause to reason through it
- **Dimension**: Safety & Quality
- **Location**: `supabase/functions/enhance/callback-failure.ts:60`
- **Detail**: The callback sends one Sentry message per failure code and records the job ID and provider detail in `extra`. The pinned Deno SDK 10.58.0 enables Dedupe by default. It compares the message, fingerprint, and stack, and ignores `extra`. With the real callback helper, SDK, and an in-memory transport, both same-code jobs reached the guarded write and only the first reached the transport. An Edge isolate that handles both events can therefore lose the second job's operator diagnostic in Sentry. The Edge log still records both. This falls short of Phase 2's per-failure Sentry requirement.
- **Fix**: Include the job ID in the Sentry message and set a stable grouping fingerprint per route and error code. Verify that two same-code jobs reach an in-memory transport with the default integrations enabled.
  - Strength: Delivers both job diagnostics while grouping related failures in a single issue. The `/start` capture at `supabase/functions/enhance/index.ts:330` is a sibling to check for repeated identical exceptions.
  - Tradeoff: Changes the Sentry message and grouping for this callback branch.
  - Confidence: HIGH — the pinned SDK and the actual callback helper exhibit the drop.
  - Blind spot: Hosted isolate reuse and the production drop rate were outside the check.
- **Decision**: FIXED — Fix now, siblings handled at the source per owner choice (drop Dedupe). The callback message names the job and carries the fingerprint `[enhance.callback, prediction_failed, <code>]` (`callback-failure.ts`). The Edge `Sentry.init` passes `integrations: withoutDedupe` (`sentry-integrations.ts`, `index.ts`). `sentry-integrations.test.ts` sends events through the real SDK and an in-memory transport: two same-code jobs are delivered with one fingerprint. A control shows the default Dedupe drops a repeated exception, which `withoutDedupe` keeps. The deliberate break (filter kept Dedupe) failed that test. Siblings: `start-core.ts` /start captureException sites (111/136/166/251/258), `index.ts` /callback catch (507) and /cancel (595, 644) are fixed by the init change; `index.ts` 226 and the shared sweep warnings (87) are n/a, since they are not job-scoped and a repeat carries no new diagnostic. Reopened: none

### F2 — JSON in prediction error text bypasses key redaction

- **Severity**: ⚠️ WARNING
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Safety & Quality
- **Location**: `supabase/functions/enhance/callback-failure.ts:46`
- **Detail**: The webhook mapper preserves nonempty strings. A provider error containing a serialized JSON object or array reaches the callback's text-only regex filters. An opaque value under a sensitive key can therefore survive into both the Edge warning and Sentry `extra.detail`. The object-valued variant already gets sensitive-key redaction, and the Replicate `/start` response handles JSON text at `supabase/functions/enhance/providers.ts:145`. The reviewed path requires a valid provider callback. No production payload exhibiting this shape was verified. [Replicate webhook payload reference](https://replicate.com/docs/topics/webhooks/receive-webhook)
- **Fix**: Share the existing JSON-object and array parsing and key-redaction behavior with the callback, then exercise a JSON-in-string error through both diagnostic sinks.
- **Decision**: FIXED — Fix now. `keyRedactedJson` moved to the new `redact-json.ts`, which `providers.ts` imports, and `callback-failure.ts` applies it to string detail. A new test in `callback-failure.test.ts` shows JSON-in-string redacted in both the Edge log and Sentry extra, and a non-JSON scalar kept as text. The deliberate break failed that test. Siblings: `openai-images.ts` `openAiDetail` raw text fixed (`keyRedactedJson(message ?? rawText)`, with a new test in `openai-images.test.ts`, and its deliberate break failed); `providers.ts` `boundedErrorDetail` n/a (already redacted). Reopened: none

### F3 — Cleanup race test issues a second global rewrite during teardown

- **Severity**: ℹ️ OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Success Criteria
- **Location**: `tests/jobs.rls.test.ts:3060`
- **Detail**: The test starts the cleanup RPC by resolving its PostgREST builder at lines 3033–3034. Teardown passes the original builder to `Promise.allSettled`, which calls its `then` again and starts a second request. The second call is normally idempotent and can still act on other newly stale rows. If teardown begins while the first request is still in flight, it awaits the second request instead of the original.
- **Fix**: Keep the native promise from `Promise.resolve` and await that same promise in the assertion and teardown.
- **Decision**: FIXED — Fix now. One native promise (`Promise.resolve(rpc)`) is awaited in both the assertion and the teardown. `tests/jobs.rls.test.ts` scrub tests 3a–3c passed against the local stack. Siblings: `tests/jobs.rls.test.ts:1162` `admission` n/a (`admit` is an async function returning a native promise). Reopened: none

### F4 — Reaper tests can pass when a failed terminal update loses its diagnostic

- **Severity**: ℹ️ OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Safety & Quality
- **Location**: `tests/photo-job-helpers.test.ts:643`
- **Detail**: Risk #1 covers jobs that stay pending without a failure signal. Phase 2 edits the reapers' abandoned-job writes, which supply the fallback terminal transition. In the scoped mutation run, the per-owner sweep could skip its update-error branch at `src/lib/services/photo-job.service.ts:460` without a failing test. The global sweep could replace its row-flip diagnostic at line 562 with an empty string. Its test only requires that a warning was called. These are existing coverage gaps. A failed transition could leave a job stalled without enough context for an operator to diagnose it.
- **Fix**: Exercise an update error in the per-owner reaper and assert actionable diagnostics for both reapers, while retaining the global test's assertion that source deletion still runs.
- **Decision**: FIXED — Fix now. The per-owner sweep gained an update-error test that asserts 0 swept, no delete, and the exact warning with owner and cause. The global flip-error test now asserts the exact row-flip warning and keeps its source-deletion assertion. Added `afterEach(vi.restoreAllMocks)` to the per-owner describe. The deliberate break (skipped the update-error branch and emptied the global message) failed both tests. Siblings: none (both reaper flip paths in `photo-job.service.ts` covered). Reopened: none

## Review Notes

- **Bookkeeping in diff**: `change.md`, `plan.md`, `plan-brief.md`, `research.md`, `conduct/phase-1-summary.md`, `conduct/phase-2-summary.md`, `conduct/triage-impl-review-phase-1-fb2183d.md`, `conduct/triage-impl-review-phase-2-5d52e75.md`, `conduct/usage.md`, `reviews/impl-review-phase-1-fb2183d.md`, `reviews/impl-review-phase-2-5d52e75.md`, and `reviews/plan-review.md`, all under this change folder.
- **Excluded local bookkeeping**: `change.md`, `conduct/usage.md`, `conduct/phase-3-summary.md`, `conduct/triage-impl-review-phase-3-3ce065a.md`, and `reviews/impl-review-phase-3-3ce065a.md`. The review read the current change metadata and prior review scope.
- Reviewed all three phases. All 16 automated rows cite phase commits that are ancestors of the reviewed head. The browser uses code-based copy, the failure writers use the shared fixed sentences, and owners can read their rewritten values through the Data API, and execution is restricted to the service role. The integration race test covers preservation of a concurrent writer's newer code and message. The extra edit in `scripts/spikes/d1-retention-check.ts:140` migrates existing callers to the new command types. Earlier phase triage recorded the shared snapshot refactor, mirrored scrubber edits, and concurrent-write guards.
- Read 37 of 41 lessons whose scope includes implementation review.
- **1.1, 2.1, 3.2** — `npm run typecheck` exited 0 (`tsc --noEmit`).
- **1.2, 2.2, 3.3** — `npm run lint` exited 0 with 0 errors and 102 warnings, matching the prior baseline.
- **1.3, 2.3** — `npm run test:unit` exited 0 with 719 tests in 40 files, including 1a–1c, 2a, and 2d.
- **1.4, 2.8, 3.4** — `npm run format:check` exited 0. Prettier reported all matched files formatted.
- **2.4** — `~/.deno/bin/deno check --config supabase/functions/enhance/deno.json supabase/functions/enhance/` exited 0.
- **2.5** — `~/.deno/bin/deno test --config supabase/functions/enhance/deno.json supabase/functions/enhance/` exited 0 with 115 tests and 14 steps, including 2b, 2c, and 2e.
- **2.6** — The plan's stale-comment scan (`! grep -rnE … src supabase/functions`) exited 0 with no matches.
- **2.7, 3.1** — `npm test` exited 0 with 809 tests in 41 files. All 90 RLS tests passed, including 3a, 3b, and 3c. The first two scratch runs omitted fixtures for unrelated tests. The complete run included the tracked skill fixtures and both licensed EXIF fixtures. The disposable Supabase stack stopped successfully.
- **Mutation** — Scoped Stryker to the job snapshot and failure-copy decision (risks #1 and #6 per the plan's catch-up read and terminal error behavior) and the four SQL update paths in `photo-job.service.ts` (risks #1 and #5 per the planned failure and reaper changes). Both runs exited 0. The snapshot/copy run killed 17 mutants and left one equivalent null-check mutant. The service run killed 21 of 28. Two surviving optional-chaining mutants and two uncovered fallback mutants require a null payload on a successful array-returning select. The remaining surviving mutants and the uncovered per-owner error block are covered by F4.
- The acceptance script exited 0. The comment review, stubbed browser failure, Sentry diagnostic confirmation, and production cleanup are pending owner acceptance. Supabase documents a maximum worker lifetime of 150 seconds on Free and 400 seconds on Pro and above, which supports the plan's ten-minute drain period. [Supabase Edge Function limits](https://supabase.com/docs/guides/functions/limits)

## Re-review 2 (2026-12-12)

- **Scope**: full
- **Session**: fresh
- **Base**: `429a92273f1f3118e20fed6b54907aa369063aa2` (previous round)
- **Head**: `429a92273f1f3118e20fed6b54907aa369063aa2`
- **Worktree**: included(`supabase/functions/enhance/callback-failure.test.ts`, `supabase/functions/enhance/callback-failure.ts`, `supabase/functions/enhance/index.ts`, `supabase/functions/enhance/openai-images.test.ts`, `supabase/functions/enhance/openai-images.ts`, `supabase/functions/enhance/providers.ts`, `supabase/functions/enhance/redact-json.ts`, `supabase/functions/enhance/sentry-integrations.test.ts`, `supabase/functions/enhance/sentry-integrations.ts`, `supabase/migrations/20261212120000_scrub_legacy_job_error_messages.sql`, `tests/jobs.rls.test.ts`, `tests/photo-job-helpers.test.ts`)
- **Checks ran at**: `429a92273f1f3118e20fed6b54907aa369063aa2` plus the included worktree edits. Integration used a disposable Supabase project on separate ports.
- **Manual acceptance**: 0 of 4 confirmed — pending: 1.5, 2.9, 2.10, 3.5
- **Verdict**: NEEDS ATTENTION
- **Findings**: 0 critical, 2 warnings, 1 observation
- **Closes**: F1, F2, F3, F4

| Dimension           | Verdict |
| ------------------- | ------- |
| Plan Adherence      | PASS    |
| Scope Discipline    | PASS    |
| Safety & Quality    | WARNING |
| Architecture        | PASS    |
| Pattern Consistency | PASS    |
| Success Criteria    | FAIL    |

### F5 — Disabling Sentry Dedupe also forwards repeated operational warnings

- **Severity**: ⚠️ WARNING
- **Impact**: 🔎 MEDIUM — real tradeoff; pause to reason through it
- **Dimension**: Safety & Quality
- **Location**: `supabase/functions/enhance/index.ts:83`
- **Detail**: The owner-approved F1 fix preserves diagnostics for separate jobs. The client-wide filter also changes warnings that carry no job ID, including the callback freshness warning at line 383. An in-memory test with the installed SDK delivered one envelope for two identical synthetic warnings with the defaults and two envelopes with Dedupe removed. Repeated operational warnings now consume more ingest in a warm isolate and can compete with the job diagnostics this change moves into Sentry. [Sentry SDK Dedupe](https://github.com/getsentry/sentry-javascript/blob/10.58.0/packages/core/src/integrations/dedupe.ts) · [Sentry event quota guidance](https://docs.sentry.io/pdfs/Admin-quick-reference-guide.pdf#page=2)
- **Fix**: Preserve deduplication for warnings without a job ID and keep separate events for job-specific failures. Verify both behaviors through the in-memory transport.
  - Strength: Keeps per-job diagnostics and the current grouping fingerprint while preserving the previous handling of repeated operational warnings.
  - Tradeoff: Adds a distinction between job-specific failures and shared operational warnings at the Sentry integration boundary.
  - Confidence: HIGH — the installed SDK exhibited both delivery counts.
  - Blind spot: Production warning volume and quota headroom are unmeasured.
- **Decision**: FIXED — Fix now. `withoutDedupe` is replaced by `withJobAwareDedupe` (`sentry-integrations.ts`, `index.ts`), which wraps the SDK's own Dedupe: an event with a non-empty `extra.jobId` bypasses it, and every other event is deduplicated as before. `sentry-integrations.test.ts` (real SDK, in-memory transport) covers three cases: two same-code callback failures delivered with one fingerprint, a second job's repeated exception delivered while the default control drops it, and a repeated no-job warning delivered once. Deliberate breaks (job check forced false, then forced true) each failed their test. Siblings: every job-scoped capture sets `extra.jobId` (`start-core.ts` captureMessage/captureException, `index.ts` /callback catch and /cancel, `complete.ts` report) and is fixed by the wrapper. No-job warnings are n/a, since they are deduplicated as intended: replay guard, prediction-id mismatch, missing `waitUntil`, provider-limit alert, shared sweep warnings. Reopened: none

### F6 — Change log whitespace fails the formatting gate

- **Severity**: ⚠️ WARNING
- **Impact**: 🏃 LOW — quick decision. Fix is obvious and narrowly scoped.
- **Dimension**: Success Criteria
- **Location**: `context/changes/cloud-error-message-leak/change.md:141`
- **Detail**: The repository-wide check for criteria 1.4, 2.8, and 3.4 exits 1. Prettier flags only the extra space between `final` and `re-review` in the conductor note.
- **Fix**: Normalize the whitespace in that note and rerun `npm run format:check`.
- **Decision**: FIXED — already resolved before this triage: another writer normalized `change.md:141` to a single space. Re-verified: `npm run format:check` exits 0. Siblings: none (format:check is repo-wide). Reopened: none

### F7 — Per-owner sweep coverage misses source deletion errors

- **Severity**: ℹ️ OBSERVATION
- **Impact**: 🏃 LOW — quick decision. Fix is obvious and narrowly scoped.
- **Dimension**: Safety & Quality
- **Location**: `src/lib/services/photo-job.service.ts:471`
- **Detail**: Phase 2's reaper change touches the abandoned-job flow behind Risk #5. Stryker could bypass the branch or remove the warning after a failed storage deletion. The test suite still passes even though the row has already flipped and the retained source can lose its immediate operator signal. The global reaper independently covers eventual deletion.
- **Fix**: Have the batch deletion return a storage error in the per-owner sweep test. Assert that the sweep reports the error and returns the count of flipped jobs.
- **Decision**: FIXED — Fix now. The per-owner sweep gained a remove-error test that asserts the flipped count (1), the attempted batch delete and the exact `source batch delete failed: storage gone` warning. The deliberate break (warning emptied) failed it. Siblings: `sweepAbandonedSourcesGlobally` remove-error test fixed, now asserting its exact warning; its deliberate break failed too. Reopened: none

### Verification

- **Bookkeeping in diff**: `change.md`, `conduct/usage.md`, `conduct/phase-3-summary.md`, `conduct/triage-impl-review-429a922.md`, `conduct/triage-impl-review-phase-3-3ce065a.md`, `reviews/impl-review-429a922.md`, and `reviews/impl-review-phase-3-3ce065a.md` under the change folder. These were excluded from the incremental implementation surface. The repo-wide formatting gate still checks them.
- Read the 37 of 41 lessons whose scope includes implementation review.
- **F1** — The real Deno SDK transport tests delivered both job failures with one grouping fingerprint and retained repeated job exceptions. F5 records the wider effect on operational warnings.
- **F2** — Callback logging and capture redact sensitive keys in serialized JSON. The Sunburst logging sibling now uses the same helper and its regression test passed.
- **F3** — The race test resolves the PostgREST builder once and awaits that native promise in the assertion and teardown. Integration verified that the migration preserves the concurrent writer's newer code and sentence. [PostgreSQL Read Committed behavior](https://www.postgresql.org/docs/17/transaction-iso.html#XACT-READ-COMMITTED)
- **F4** — Mutants that skipped the per-owner flip-error branch or emptied either flip-error warning were killed. The global test still checks that deletion runs after a flip error.
- **1.1, 2.1, 3.2** — `npm run typecheck` exited 0.
- **1.2, 2.2, 3.3** — `npm run lint` exited 0 with 0 errors and 102 existing warnings.
- **1.3, 2.3** — `npm run test:unit` exited 0 with 720 tests across 40 files.
- **1.4, 2.8, 3.4** — `npm run format:check` exited 1. Its only warning named `context/changes/cloud-error-message-leak/change.md` (F6).
- **2.4** — `~/.deno/bin/deno check --config supabase/functions/enhance/deno.json supabase/functions/enhance/` exited 0.
- **2.5** — The matching `deno test` command exited 0 with 120 tests and 14 steps.
- **2.6** — The planned stale-comment scan found no matches. The underlying `grep` exited 1.
- **2.7, 3.1** — `npm test` exited 0 with 810 tests across 41 files, including 90 RLS tests and cleanup cases 3a–3c. A port collision prevented the first scratch stack from starting. The retry used separate ports and ran the complete suite.
- **Mutation** — `npx --no-install stryker run --mutate 'src/lib/services/photo-job.service.ts:450-490,src/lib/services/photo-job.service.ts:550-568'` used a temporary incremental cache and exited 0. Of 31 mutants, 16 were killed, 11 survived and 4 had no coverage. The storage-error warning is F7. The remaining mutants concern successful selects returning null despite the array contract, empty-source filtering defensively applied to stored paths, and an informational row-cap warning. The tested batch limit and hourly retention backstop cover the corresponding functional boundaries.
- The acceptance script exited 0 and returned `pending` for all four Manual rows.

## Re-review 3 (2026-12-12)

- **Scope**: full
- **Session**: fresh
- **Base**: `429a92273f1f3118e20fed6b54907aa369063aa2` (previous round)
- **Head**: `429a92273f1f3118e20fed6b54907aa369063aa2`
- **Worktree**: included(`supabase/functions/enhance/callback-failure.test.ts`, `supabase/functions/enhance/callback-failure.ts`, `supabase/functions/enhance/index.ts`, `supabase/functions/enhance/openai-images.test.ts`, `supabase/functions/enhance/openai-images.ts`, `supabase/functions/enhance/providers.ts`, `supabase/functions/enhance/redact-json.ts`, `supabase/functions/enhance/sentry-integrations.test.ts`, `supabase/functions/enhance/sentry-integrations.ts`, `supabase/migrations/20261212120000_scrub_legacy_job_error_messages.sql`, `tests/jobs.rls.test.ts`, `tests/photo-job-helpers.test.ts`)
- **Checks ran at**: `429a92273f1f3118e20fed6b54907aa369063aa2` plus the included worktree edits. Integration used a disposable Supabase project on separate ports.
- **Manual acceptance**: 0 of 4 confirmed — pending: 1.5, 2.9, 2.10, 3.5
- **Verdict**: NEEDS ATTENTION
- **Findings**: 0 critical, 1 warning, 0 observations
- **Closes**: F5, F6, F7

| Dimension           | Verdict |
| ------------------- | ------- |
| Plan Adherence      | PASS    |
| Scope Discipline    | PASS    |
| Safety & Quality    | WARNING |
| Architecture        | PASS    |
| Pattern Consistency | PASS    |
| Success Criteria    | PASS    |

### F8 — Sunburst clips diagnostic text before redacting tokens

- **Severity**: ⚠️ WARNING
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Safety & Quality
- **Location**: `supabase/functions/enhance/openai-images.ts:353`
- **Detail**: The JSON redaction follow-up covers serialized objects and arrays. Plain-text gateway responses and ordinary OpenAI `error.message` strings still hit the 200-character field cap before the token scrub. Calling `openAiDetail` directly with a synthetic key spanning the cap exposed its prefix and 19 characters in the result. The full value matched the scrubber’s 20-character minimum, and the clipped value fell below it. The same ordering applies to the 64-character code and type fields. The affected sink is the operator-facing Edge log.
- **Fix**: Apply the existing string scrubber to each complete field before its length cap, keeping JSON key redaction for structured text. Add a regression assertion for a synthetic token that spans the cap.
- **Decision**: FIXED — Fix now. `openAiDetail`'s `field` helper scrubs each whole field (`scrubRedactString(oneLine(v))`) before its cap. JSON key redaction and the final scrub of the line stay. A new test in `openai-images.test.ts` places a synthetic `sk-proj-` key 9 characters before the message cap, the code cap and the raw-text cap, and asserts that no prefix survives. The deliberate break (clip before scrub) failed it. `deno check` exits 0, `deno test` exits 0 with 122 tests and 14 steps, and `npm run format:check` exits 0. Siblings: `callback-failure.ts` n/a (scrubs the whole detail before bounding, documented at line 10), `providers.ts` `boundedErrorDetail` n/a (scrubs, then slices), and `sentry-scrub.ts` `scrubRedactString` n/a (truncates after its own scrub). Reopened: none (no Manual row is `[x]`)

### Verification

- **Bookkeeping in diff**: `change.md`, `conduct/usage.md`, `conduct/phase-3-summary.md`, `conduct/triage-impl-review-429a922.md`, `conduct/triage-impl-review-phase-3-3ce065a.md`, `reviews/impl-review-429a922.md`, and `reviews/impl-review-phase-3-3ce065a.md` under the change folder. These were excluded from the incremental implementation surface. The repo-wide formatting gate included them.
- Selected 37 of 41 lessons whose scope includes implementation review.
- **F5** — The real Deno SDK transport tests delivered both job exceptions and deduplicated the repeated no-job warning. The callback events kept their grouping fingerprint.
- **F6** — The formatting gate passed with the normalized conductor note.
- **F7** — Both sweep deletion-failure tests assert the warning and the per-owner test also asserts the successful row-flip count.
- **1.1, 2.1, 3.2** — `npm run typecheck` exited 0.
- **1.2, 2.2, 3.3** — `npm run lint` exited 0 with 0 errors and 102 existing warnings.
- **1.3, 2.3** — `npm run test:unit` exited 0 with 721 tests across 40 files.
- **1.4, 2.8, 3.4** — `npm run format:check` exited 0. Prettier reported all matched files formatted.
- **2.4** — `~/.deno/bin/deno check --config supabase/functions/enhance/deno.json supabase/functions/enhance/` exited 0.
- **2.5** — The matching `deno test` command exited 0 with 121 tests and 14 steps.
- **2.6** — The plan's stale-comment scan found no matches. The underlying `grep` exited 1.
- **2.7, 3.1** — `npm test` exited 0 with 811 tests across 41 files, including all 90 RLS tests. Cleanup cases 3a–3c passed, including preservation of a concurrent writer's newer code and message. The disposable stack was stopped.
- **Mutation** — Scoped Stryker to `photo-job.service.ts:450-490` and `:550-568` for risks #1 and #5, where the reaper writes the fallback terminal state and handles source retention. It exited 0 with 19 killed, 10 survived, and 2 uncovered. The source-delete warning mutants from F7 were killed. The remaining mutants concern null array fallbacks, empty-source handling covered by the retention backstop, and the informational row-cap warning. The batch limit is asserted.
- The acceptance script exited 0 and returned `pending` for all four Manual rows.

## Re-review 4 (2026-12-12)

- **Scope**: full
- **Session**: fresh
- **Base**: `429a92273f1f3118e20fed6b54907aa369063aa2` (previous round)
- **Head**: `429a92273f1f3118e20fed6b54907aa369063aa2`
- **Worktree**: included(`supabase/functions/enhance/callback-failure.test.ts`, `supabase/functions/enhance/callback-failure.ts`, `supabase/functions/enhance/index.ts`, `supabase/functions/enhance/openai-images.test.ts`, `supabase/functions/enhance/openai-images.ts`, `supabase/functions/enhance/providers.ts`, `supabase/functions/enhance/redact-json.ts`, `supabase/functions/enhance/sentry-integrations.test.ts`, `supabase/functions/enhance/sentry-integrations.ts`, `supabase/migrations/20261212120000_scrub_legacy_job_error_messages.sql`, `tests/jobs.rls.test.ts`, `tests/photo-job-helpers.test.ts`)
- **Checks ran at**: `429a92273f1f3118e20fed6b54907aa369063aa2` plus the included worktree edits. Integration used a disposable copy with the current migration and test changes.
- **Manual acceptance**: 0 of 4 confirmed — pending: 1.5, 2.9, 2.10, 3.5
- **Verdict**: NEEDS ATTENTION
- **Findings**: 0 critical, 1 warning, 0 observations
- **Closes**: F8

| Dimension           | Verdict |
| ------------------- | ------- |
| Plan Adherence      | PASS    |
| Scope Discipline    | PASS    |
| Safety & Quality    | WARNING |
| Architecture        | PASS    |
| Pattern Consistency | PASS    |
| Success Criteria    | PASS    |

### F9 — Sunburst log metadata bypasses JSON key redaction

- **Severity**: ⚠️ WARNING
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Safety & Quality
- **Location**: `supabase/functions/enhance/openai-images.ts:357`
- **Detail**: `openAiDetail` key-redacts the message or raw body before applying the string scrubber. It sends the provider's string-valued `error.code` and `error.type` through the string scrubber alone. A local probe put the same serialized JSON with a synthetic opaque `authorization` value into each field. The returned line retained that value for both metadata fields and removed it for the message. `providers.ts:396` sends this line to the operator-facing Edge log. The probe used synthetic input.
- **Fix**: Apply the existing JSON key redaction to all three fields before string scrubbing and clipping. Add a regression assertion for each metadata field.
- **Decision**: FIXED — Fix now. `openAiDetail`'s `field` helper now applies `keyRedactedJson` to every field (message or raw text, code, type), then the string scrub, then the cap. The message no longer gets its own separate key redaction. A new test in `openai-images.test.ts` puts serialized JSON with an opaque `authorization` value into `error.code` and then into `error.type`, and asserts that it is redacted. The deliberate break (key redaction on the message only) failed it. `deno check` exits 0, `deno test` exits 0 with 123 tests and 14 steps, and `npm run format:check` exits 0. Siblings: `callback-failure.ts` `detailText` n/a (its single detail field is already key-redacted or deep-scrubbed), `providers.ts` `boundedErrorDetail` n/a (already key-redacted), and `failureMessage`'s OpenAI code n/a (`safeOpenAiCode` admits only a short identifier). Reopened: none (no Manual row is `[x]`)

### Verification

- **Bookkeeping in diff**: `change.md`, `conduct/usage.md`, `conduct/phase-3-summary.md`, `conduct/triage-impl-review-429a922.md`, `conduct/triage-impl-review-phase-3-3ce065a.md`, `reviews/impl-review-429a922.md`, and `reviews/impl-review-phase-3-3ce065a.md` under the change folder. The repository-wide format check included these files.
- Selected 37 of 41 lessons whose scope includes implementation review.
- **F8** — The Deno regression test passed. A separate local probe confirmed that the string scrubber removes a cap-spanning token in the message, raw response text, code, and type.
- **1.1, 2.1, 3.2** — `npm run typecheck` exited 0.
- **1.2, 2.2, 3.3** — `npm run lint` exited 0 with 0 errors and 102 existing warnings.
- **1.3, 2.3** — `npm run test:unit` exited 0 with 721 tests across 40 files.
- **1.4, 2.8, 3.4** — `npm run format:check` exited 0. Prettier reported all matched files formatted.
- **2.4** — `~/.deno/bin/deno check --config supabase/functions/enhance/deno.json supabase/functions/enhance/` exited 0.
- **2.5** — The matching `deno test` command exited 0 with 122 tests and 14 steps.
- **2.6** — The exact planned stale-comment scan produced no matches. The underlying `grep` exited 1.
- **2.7, 3.1** — `npm test` exited 0 with 811 tests across 41 files, including 90 RLS tests. Cleanup cases 3a–3c passed on a fresh isolated database. The disposable stack was stopped.
- **Mutation** — `npx --no-install stryker run --mutate 'src/lib/services/photo-job.service.ts:450-490,src/lib/services/photo-job.service.ts:550-568'` exited 0 with 19 killed, 10 survived, and 2 uncovered. The plan maps these reaper transitions to surfacing terminal failure (risk #1) and source deletion (risk #5). The survivors and uncovered mutants affect defensive null or empty-path handling and the informational row-cap warning. The storage-delete error warnings and the actual batch ceiling have coverage.
- The acceptance script exited 0 and returned `pending` for all four Manual rows.
