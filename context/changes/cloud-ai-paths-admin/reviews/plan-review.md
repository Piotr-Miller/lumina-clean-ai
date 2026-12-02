<!-- PLAN-REVIEW-REPORT -->

# Plan Review — Cloud AI Caps in the Database + Owner Admin Panel

- **Plan**: `context/changes/cloud-ai-paths-admin/plan.md`
- **Mode**: Deep
- **Date**: 2026-12-02
- **Plan sha256**: 6ff33e3f09b093f5877d72a00a2d3ab65b334abc292fbf57cd03024d9b20d226
- **Plan sha256 after triage**: 8db746ff62b33406292e6cb726d22f3572aebd794a4f6acce307e076a858b80c
- **Verdict**: RETHINK
- **Findings**: 5 critical, 5 warnings

## Verdicts

| Dimension              | Verdict |
| ---------------------- | ------- |
| Requirement Definition | FAIL    |
| End-State Alignment    | FAIL    |
| Lean Execution         | PASS    |
| Architectural Fitness  | WARNING |
| Blind Spots            | FAIL    |
| Plan Completeness      | FAIL    |

## Grounding

Checked 36 existing paths, 10 proposed paths, five phase headings and 27 Progress rows. Reviewed 30 of 40 lesson entries. All 11 recorded command results matched the planning baseline, including 498 passing unit tests and two expected failing searches. The brief and plan aligned on scope. The brief gave a clearer limit precedence. Eleven of twelve definitions were attributed to owner or product decisions and the positive env ceiling was marked as a plan assumption.

The independent walkthrough used two distinct Bread jobs with equal estimates of $0.0025, a repeated job ID, a legacy job, an empty path, a request crossing UTC midnight and a failed job with no prediction ID. Distinct retained rows both count, the primary key rejects the duplicate, and the migration gives the legacy job the seed estimate. The empty path, lock-crossing timestamp and ambiguous provider outcome informed F7 and F8.

## Findings

### F1 — Fresh Supabase stacks cannot read the new policy tables

- **Severity**: ❌ CRITICAL
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: End-State Alignment
- **Location**: Phase 1
- **Detail**: Invoker RPCs and the panel need table privileges. The pinned CLI can omit the implicit `service_role` grants, as documented in `supabase/migrations/20260804212000_explicit_service_role_grants_on_jobs.sql:7-20`.
- **Fix**: Grant service-role `SELECT` and `UPDATE`, restrict RPC execution explicitly and verify positive and negative role cases after a fresh reset.
- **Decision**: FIXED — explicit grants and fresh-stack coverage; edited: Desired End State, Phase 1; reopened: none

### F2 — Missing settings can bypass required database caps

- **Severity**: ❌ CRITICAL
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Blind Spots
- **Location**: Phase 1
- **Detail**: The singleton can be absent. PostgreSQL's `least(NULL, p_env_cap)` uses the env cap, while comparisons with a missing monthly cap yield null. [PostgreSQL conditional expressions](https://www.postgresql.org/docs/17/functions-conditional.html#FUNCTIONS-GREATEST-LEAST)
- **Fix**: Fail closed before checking limits when the singleton is missing. Test the absence with an active path and positive env cap.
- **Decision**: FIXED — return paused without inserting; edited: Definitions, Critical Implementation Details, Phase 1; reopened: none

### F3 — The migration breaks the Phase 1 gate and existing browser flows

- **Severity**: ❌ CRITICAL
- **Impact**: 🔎 MEDIUM — real tradeoff; pause to reason through it
- **Dimension**: End-State Alignment
- **Location**: Phases 1–2 and 4
- **Detail**: `src/lib/services/photo-job.service.ts:122-130` and the existing integration callers still use the old signature in the original Phase 1. The paused migration seed then blocks existing positive Cloud browser flows after CI resets the database. Env 0 protects create-job during production rollout, while the admin page needs the new schema immediately.
- **Fix A ⭐ Recommended**: Land the database and Worker cutover in one verified phase. Set explicit local fixtures for the existing integration and stubbed browser tests.
  - Strength: Exercises the migration through the real callers.
  - Tradeoff: Larger first phase.
  - Confidence: HIGH — current RPC arguments and CI reset are verified.
  - Blind spot: Fixture integration still needs a full local run.
- **Fix B**: Keep a temporary compatible RPC delegating to the locked gate. Apply the same fixture changes.
  - Strength: Independently verifiable implementation phases.
  - Tradeoff: Two signatures and a cleanup.
  - Confidence: HIGH — PostgreSQL supports the two signatures.
  - Blind spot: Both variants need coverage during the transition.
- **Decision**: FIXED — Fix A; edited: Implementation Approach, Critical Implementation Details, Phase 1, Phase 2, Testing Strategy, Migration Notes, Plan Brief; reopened: none

### F4 — The inherited env default can silently cap the panel at 50

- **Severity**: ❌ CRITICAL
- **Impact**: 🔎 MEDIUM — real tradeoff; pause to reason through it
- **Dimension**: Requirement Definition
- **Location**: Definitions and Worker cutover
- **Detail**: Preserving the default in `astro.config.mjs:132-139` makes an administrator's saved cap of 100 effective at 50 even when the env secret is unset.
- **Fix**: Define unset, zero and positive values. Display the configured and effective values and prove each case.
  - Strength: Saving a panel cap has a predictable effect.
  - Tradeoff: Env schema, handler normalization and panel change together.
  - Confidence: HIGH — the current default is explicit.
  - Blind spot: The chosen runtime value still needs verification on the built Worker.
- **Decision**: FIXED — an explicitly configured positive value applies a ceiling, 0 pauses, and unset uses the DB cap; edited: Definitions, Phase 1, Phase 3, Phase 5, Plan Brief; reopened: none

### F5 — Two typed callers are missing from the service migration

- **Severity**: ❌ CRITICAL
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Plan Completeness
- **Location**: Original Phase 2
- **Detail**: `scripts/f01-smoke.ts:120` and `scripts/spikes/d1-live-submit.ts:71` pass `cap` and assume a nullable result. Both are in the TypeScript graph.
- **Fix**: Update both call sites and surface the rejection reason before accessing job fields.
- **Decision**: FIXED — both typed callers included in the cutover; edited: Phase 1; reopened: none

### F6 — Path activation and disabling lack a shared transaction

- **Severity**: ⚠️ WARNING
- **Impact**: 🔎 MEDIUM — real tradeoff; pause to reason through it
- **Dimension**: Architectural Fitness
- **Location**: Phases 1 and 3
- **Detail**: Immediate uniqueness can reject a one-statement flag swap. Independent enable and activate writes can leave the active path disabled. The original plan also gives conflicting guidance on disabling the only path while paused.
- **Fix**: Define a whole-form transactional path write with an invariant on enabled active rows and a clear pause path.
  - Strength: A refused edit leaves all fields intact.
  - Tradeoff: One shared database write boundary for path changes.
  - Confidence: HIGH — the transaction covers validation and writes.
  - Blind spot: Race and rollback cases require integration verification.
- **Decision**: FIXED — active paths stay enabled even when paused, and one locked RPC performs whole-form path updates; edited: Definitions, Critical Implementation Details, Phase 1, Phase 3, Plan Brief; reopened: none

### F7 — A failed job with no prediction ID can still have reached Replicate

- **Severity**: ⚠️ WARNING
- **Impact**: 🔎 MEDIUM — real tradeoff; pause to reason through it
- **Dimension**: Requirement Definition
- **Location**: Counted jobs and estimated cost
- **Detail**: Provider creation precedes recording the prediction ID in `supabase/functions/enhance/index.ts:346-384`. Auth-user deletion cascades to jobs under `supabase/migrations/20260528120000_create_jobs_table.sql:32`.
- **Fix**: Scope budgets to reservations on retained counted rows and document exactly when reservations release.
  - Strength: The usage promise matches the data the system records.
  - Tradeoff: A durable accounting ledger would need a separate change.
  - Confidence: HIGH — the two lifecycle paths were verified.
  - Blind spot: Frequency of ambiguous provider outcomes is unknown.
- **Decision**: FIXED — preserve Bread accounting and document ambiguous outcomes and deletion; edited: Definitions, Desired End State, What We're NOT Doing, Phase 1, Plan Brief; reopened: none

### F8 — The panel has no exact usage-query contract

- **Severity**: ⚠️ WARNING
- **Impact**: 🔎 MEDIUM — real tradeoff; pause to reason through it
- **Dimension**: End-State Alignment
- **Location**: Phases 1 and 3
- **Detail**: The Data API limits row responses to 1,000 per `supabase/config.toml:16-18`. The original plan does not choose which clock instant owns a request waiting across midnight. [PostgreSQL timestamp semantics](https://www.postgresql.org/docs/17/functions-datetime.html#FUNCTIONS-DATETIME-CURRENT)
- **Fix**: Use service-role SQL aggregates with exact numeric sums and a common UTC window rule. Use one post-lock timestamp for admission and the stored row.
  - Strength: Panel totals and admission share the same accounting rule.
  - Tradeoff: One additional read RPC.
  - Confidence: HIGH — documented row limit and transaction timestamp behavior.
  - Blind spot: Boundary, scale and empty-group behavior still need integration verification.
- **Decision**: FIXED — SQL aggregate and explicit post-lock admission timestamp with deterministic verification; edited: Definitions, Critical Implementation Details, Phase 1, Phase 3, Testing Strategy, Performance Considerations, Plan Brief; reopened: none

### F9 — Two simultaneous limit failures have ambiguous precedence

- **Severity**: ⚠️ WARNING
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Requirement Definition
- **Location**: Admission check order
- **Detail**: Daily-before-monthly and count-before-budget give different outcomes when a daily budget and monthly count both fail.
- **Fix**: Spell out the reason order and pin the mixed-failure case.
- **Decision**: FIXED — ordered all four levels with counts first; edited: Critical Implementation Details, Phase 1, Plan Brief; reopened: none

### F10 — Five manual checks have broken acceptance surfaces

- **Severity**: ⚠️ WARNING
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Plan Completeness
- **Location**: Phases 2, 3 and 5
- **Detail**: The acceptance script treated `updated_by` as a file for four panel rows and found no surface for the live rollout. The Enhance smoke used the dev server despite the React SSR failure already documented in `playwright.config.ts:35-44`.
- **Fix**: Declare concrete file surfaces, use built workerd for the smoke and correct the verification references.
- **Decision**: FIXED — explicit surfaces, built workerd and corrected cross-references; edited: Definitions, What We're NOT Doing, Phase 2, Phase 3, Phase 5; reopened: none

## Triage summary

All ten recommended fixes were applied with owner authorization. Phase 1 owns the migration and Worker cutover. Phase 2 preserves the existing verification and acceptance rows. The triaged plan is **SOUND** for implementation. Automated implementation gates and the owner acceptance checks are pending.
