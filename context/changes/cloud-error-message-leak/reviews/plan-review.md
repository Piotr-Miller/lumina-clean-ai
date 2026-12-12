<!-- PLAN-REVIEW-REPORT -->

# Plan Review: Cloud error message leak

- **Plan**: `context/changes/cloud-error-message-leak/plan.md`
- **Mode**: Deep
- **Date**: 2026-12-12
- **Plan sha256**: 9483b3f5fa8f8393a92daeb452d5c5c40aaeded30e5e68f00b09fd04315acf51
- **Plan sha256 after triage**: f892647d121ca32345d286153ccb8718d49c4cc821d582f4bc16ca291398ad28
- **Verdict**: RETHINK
- **Findings**: 1 critical, 2 warnings, 1 observation

Resolve the scope for legacy rows before implementation. The plan's code-to-copy design fits the app, but its checks can pass while historical diagnostic text remains readable.

## Verdicts

| Dimension              | Verdict |
| ---------------------- | ------- |
| Requirement Definition | FAIL    |
| End-State Alignment    | WARNING |
| Lean Execution         | PASS    |
| Architectural Fitness  | PASS    |
| Blind Spots            | WARNING |
| Plan Completeness      | WARNING |

## Grounding

Of 27 paths, 25 exist, the new record-map module has a valid parent, and one test path is missing. The brief and plan agree on both phases and the prospective-only write policy. All 15 verification entries match Progress. The lesson filter selected 31 of 41 entries for this review stage.

All seven replayed checks matched their planning exit codes. Type checking, lint, formatting, 664 unit tests, the Deno check, and 108 Deno tests exited 0. The stale-comment search exited 1 with its seven expected matches. Verification used the local checkout.

The change is a code-to-copy lookup with no ranking, deduplication, or time-window selection, so a dataset walkthrough was unnecessary. The review traced an owner-visible legacy row and used a synthetic boundary case to check diagnostic redaction.

## Findings

### F1 — Legacy error text remains readable through the Data API

- **Severity**: ❌ CRITICAL
- **Impact**: 🔎 MEDIUM — real tradeoff; pause to reason through it
- **Dimension**: Requirement Definition
- **Location**: Definitions, What We're NOT Doing, and Migration Notes
- **Detail**: The owner decided that `jobs.error_message` holds application text only. The plan adds a cutoff of “written from now on.” An owner can still read a legacy failed row through the existing table-level SELECT grant and owner policy after the page stops displaying its text. The Worker also deploys before the Edge Function, so the old Edge can write more raw messages during rollout. [Owner decision](../research.md#decisions-owner-2026-12-11) · [Plan scope](../plan.md#what-were-not-doing) · [Jobs policy and grants](../../../../supabase/migrations/20260528120000_create_jobs_table.sql#L85) · [Deploy workflow](../../../../.github/workflows/ci.yml#L583) · [Supabase Data API security](https://supabase.com/docs/guides/api/securing-your-api)
- **Fix A ⭐ Recommended**: Plan a targeted cleanup after the old writers are retired, then verify a seeded legacy row through the owner's Data API session.
  - Strength: Closes both channels for existing and future rows.
  - Tradeoff: Requires a data change.
  - Confidence: HIGH — the current grant and policy establish owner read access.
  - Blind spot: The number of affected production rows is unverified.
- **Fix B**: Get explicit approval for a prospective-only guarantee. Record the deployment cutoff and the residual Data API exposure.
  - Strength: Avoids rewriting historical rows.
  - Tradeoff: Legacy diagnostic text remains owner-readable.
  - Confidence: HIGH — the current grant and policy establish the resulting behavior.
  - Blind spot: The owner's acceptance is pending.
- **Decision**: FIXED — Fix A; edited: Definitions, Desired End State, What We're NOT Doing, Implementation Approach, Phase 3 — Legacy rows hold app text too (new), Testing Strategy, Migration Notes, Progress; reopened: none

### F2 — Callback diagnostics are clipped before redaction

- **Severity**: ⚠️ WARNING
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Blind Spots
- **Location**: Phase 2, Replicate classification and Edge writers
- **Detail**: Phase 2 caps `detail` at 300 characters in the mapper, then gives it to Sentry and the Edge log. The scrubber redacts before truncating when it receives the full string. A local probe with synthetic data confirmed that clipping first can leave part of an email address visible because the scrubber no longer recognizes it. [Planned handoff](../plan.md#4-replicate-classification) · [Scrub order](../../../../supabase/functions/enhance/sentry-scrub.ts#L36)
- **Fix**: Classify from the full diagnostic, redact it before applying the output cap, and test a sensitive value that crosses the cap.
- **Decision**: FIXED — Fix; edited: Phase 2 §4 Replicate classification, Phase 2 §5 Edge writers, Phase 2 §6 Tests (2d); reopened: none

### F3 — The verification can miss a broken row-to-screen path

- **Severity**: ⚠️ WARNING
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: End-State Alignment
- **Location**: Testing Strategy and Phase 2 manual verification
- **Detail**: The stall spec can see the expected timeout copy as soon as the hook sets its local `timedOut` flag. That assertion can pass before the timeout row is written, so it leaves the Realtime and catch-up read paths unverified for failure copy. The manual Sunburst check would cover that gap, but the existing stub defaults to success and the harness explicitly invokes `/start`. The plan's steps specify neither setup. [Local timeout](../../../../src/components/hooks/useCloudJob.ts#L178) · [Stall assertion](../../../../tests/e2e/cloud-stall-surfaces-timeout.spec.ts#L140) · [Sunburst harness](../../../../tests/e2e/sunburst-generative-edit.spec.ts#L265) · [Manual steps](../plan.md#manual-testing-steps)
- **Fix**: Specify a local stub that returns a deliberate `500` with a known code, use the existing `/start` harness, confirm the stub received the request, and verify both the rendered copy and the stored row.
- **Decision**: FIXED — Fix; edited: What We're NOT Doing, Phase 2 §8 OpenAI stub failure mode (new), Phase 2 Manual Verification, Manual Testing Steps; reopened: none

### F4 — Phase 2 lists a timeout test that does not exist

- **Severity**: ℹ️ OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Plan Completeness
- **Location**: Phase 2 test file list
- **Detail**: `tests/timeout.handler.test.ts` is absent, and the plan supplies no creation intent or assertions for it. [Phase 2 test list](../plan.md#6-tests)
- **Fix**: Remove the stale entry and identify the existing checks that cover the timeout write.
- **Decision**: FIXED — Fix; edited: Phase 2 §6 Tests; reopened: none

## Re-review 2 (2026-12-12)

- **Mode**: Deep
- **Scope**: Sections edited in round 1 triage. The plan hash matches the recorded post-triage hash. Checked the brief and current code where they bear on those edits.
- **Plan sha256**: f892647d121ca32345d286153ccb8718d49c4cc821d582f4bc16ca291398ad28
- **Plan sha256 after triage**: 6d3672823a6923ab16dcf48054861d78ca226e31aa5f67271c5896cfb3f36627
- **Verdict**: REVISE
- **Findings**: 0 critical, 3 warnings, 3 observations
- **Closes**: F2, F3, F4

| Dimension              | Verdict |
| ---------------------- | ------- |
| Requirement Definition | PASS    |
| End-State Alignment    | WARNING |
| Lean Execution         | PASS    |
| Architectural Fitness  | PASS    |
| Blind Spots            | WARNING |
| Plan Completeness      | WARNING |

### Grounding

The plan now includes the owner-approved legacy data cleanup and a test that reads the rewritten row through the owner's Data API session. F1 remains open through F5 because the production procedure can run while an old writer is still active. The callback design now redacts full detail before capping it (F2), the local Sunburst check now requires an actual upstream stub failure and observation of the row and page (F3), and Phase 2 names the existing timeout coverage (F4).

All 20 declared file and manual surface paths resolve to an existing file or one of the two planned files with existing parent directories. The phase headings and 20 verification rows align with Progress. The lesson filter selected 31 of 41 entries. This change uses a fixed code map and a mechanical row rewrite, so no ranking or deduplication walkthrough was needed. The review traced a late write from an in-flight invocation and checked the effect of the existing update trigger.

Six of seven replayed checks matched their planning exits. Type checking, lint, 664 unit tests, the cached Deno check and 108 Deno tests exited 0. The stale-comment search matched the seven expected lines and its inverted status was 1. Repo-wide formatting exited 1 on the existing conductor usage log (F9). No database, deployment, or live-provider check was run.

### F5 — Cleanup can finish before the last old writer

- **Severity**: ⚠️ WARNING
- **Impact**: 🔎 MEDIUM — real tradeoff; pause to reason through it
- **Dimension**: End-State Alignment
- **Location**: Phase 3 manual verification and Migration Notes
- **Detail**: F1's cleanup reaches the right rows. Its rollout cutoff is the successful Edge deploy. A Sunburst invocation already running on the old version can remain alive in `waitUntil` after the 202 response and write its failure after cleanup. The count can return zero before that write. The plan also lacks a recovery step if operators roll either writer back to its pre-fix version. [Planned cutoff](../plan.md#migration-notes) · [Background start](../../../../supabase/functions/enhance/start-core.ts#L154) · [Failure write](../../../../supabase/functions/enhance/start-core.ts#L247) · [Supabase background task lifecycle](https://supabase.com/docs/guides/functions/background-tasks)
- **Fix**: Verify the new Worker and Edge revisions are serving, allow old invocations to drain for the applicable runtime window, then run the cleanup and the read-only count. Record that a rollback to either old writer requires the procedure again after redeploying the fixed revision.
  - Strength: The check comes after the last possible write from the pre-fix code.
  - Tradeoff: Production acceptance takes an extra runtime window.
  - Confidence: HIGH — the current code explicitly keeps the in-flight task alive after responding.
  - Blind spot: The production project's runtime window and rollout convergence were not measured in this review.
- **Decision**: FIXED — Fix; edited: Phase 3 Manual Verification, Migration Notes; reopened: none

### F6 — The redaction regression test bypasses the callback sinks

- **Severity**: ⚠️ WARNING
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Blind Spots
- **Location**: Phase 2 §§4–6, case 2d
- **Detail**: Case 2d tests the outcome mapper and then calls the app scrubber directly. It still passes if the production callback clips the text before redacting it or sends the raw text to its Edge log. Scrubber parity checks the two scrubbers and does not verify how the callback supplies their inputs. The local Sunburst check exercises `/start`, so it cannot catch a regression in the Replicate callback. [Phase 2 contract and test](../plan.md#4-replicate-classification) · [Callback routing](../../../../supabase/functions/enhance/index.ts#L429) · [Scrub order](../../../../supabase/functions/enhance/sentry-scrub.ts#L36)
- **Fix**: Route the cap-straddling fixture through the production callback's failure handling and assert that the log and Sentry capture receive redacted, bounded detail and that the row write receives only the code.
- **Decision**: FIXED — Fix; edited: Phase 2 §5 Edge writers, Phase 2 §6 Tests (2e), Phase 2 Automated Verification, Testing Strategy; reopened: none

### F7 — The brief still excludes the approved migration

- **Severity**: ⚠️ WARNING
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Plan Completeness
- **Location**: Plan Brief scope, phases, and success criteria
- **Detail**: The brief says “No migration,” explicitly lists rewriting existing rows out of scope, and stops after Phase 2. A reader following the brief can ship the UI and writer changes while leaving owners able to read raw historical detail. The brief also still credits the stall spec with proving row-to-screen wiring, which the plan corrected during F3 triage. [Plan brief](../plan-brief.md#key-decisions-made) · [Phase 3](../plan.md#phase-3-legacy-rows-hold-app-text-too)
- **Fix**: Sync the brief's scope, phase list, rollout acceptance, and verification summary to the revised plan.
- **Decision**: FIXED — Fix; edited: plan-brief.md (Desired End State, Key Decisions, Scope, Phases at a Glance, Success Criteria); plan.md unchanged by this fix; reopened: none

### F8 — Cleanup also advances `updated_at`

- **Severity**: ℹ️ OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Plan Completeness
- **Location**: Phase 3 cleanup contract and case 3a
- **Detail**: Phase 3 promises “No other column changes.” Every jobs update runs `jobs_set_updated_at`, so the proposed UPDATE also advances `updated_at` on each rewritten row. Case 3a checks the resulting text but would miss the timestamp change. Current cap and result retention logic use `created_at`, so this does not change those behaviors. [Cleanup contract](../plan.md#1-cleanup-function) · [Timestamp trigger](../../../../supabase/migrations/20260528120000_create_jobs_table.sql#L58) · [Admission window](../../../../supabase/migrations/20261205120000_sunburst_path_and_pilot_bypass.sql) · [Result retention](../../../../supabase/migrations/20261206120000_reaper_stale_result_paths.sql)
- **Fix**: Document the normal `updated_at` change and assert that the rewrite preserves job status, code, and completion time, leaving the trigger active.
- **Decision**: FIXED — Fix; edited: Phase 3 §1 Cleanup function, Phase 3 §2 Tests (3a); reopened: none

### F9 — The repo-wide formatting gate already fails

- **Severity**: ℹ️ OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Plan Completeness
- **Location**: Phase 1 and Phase 2 formatting baselines
- **Detail**: The recorded formatting exit is 0. On this checkout it exits 1 and names only this change's existing conductor usage log. That file can block phase verification even with correct implementation code. [Usage log](../conduct/usage.md)
- **Fix**: Format that Markdown file and rerun the repo-wide formatting gate before the first phase.
- **Decision**: FIXED — Fix differently: the conductor (ai-toolkit `appendUsage`) now re-renders the usage table Prettier-padded on every append and `recordReview` matches logged steps padding-tolerantly; this change's `conduct/usage.md` re-padded, repo-wide `npm run format:check` exits 0; edited: none; reopened: none

### F10 — Historical Replicate detail disappears during cleanup

- **Severity**: ℹ️ OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: End-State Alignment
- **Location**: Desired End State and Phase 3 Migration Notes
- **Detail**: “Every failure's detail is in Sentry” now appears beside a historical rewrite. The current Replicate failure callback writes its detail to the row with no diagnostic capture. Phase 3 will remove that historical detail, and the new capture only runs for callbacks handled by the new code. [Current callback branch](../../../../supabase/functions/enhance/index.ts#L429) · [Desired end state](../plan.md#desired-end-state)
- **Fix**: Scope the Sentry guarantee to failures handled by the new code and document the expected loss of historical row-only diagnostics during cleanup.
- **Decision**: FIXED — Fix; edited: Desired End State, Phase 3 Overview; reopened: none
