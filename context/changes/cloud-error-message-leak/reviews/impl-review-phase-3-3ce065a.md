<!-- IMPL-REVIEW-REPORT -->

# Implementation Review: Cloud error message leak

- **Plan**: `context/changes/cloud-error-message-leak/plan.md`
- **Scope**: Phase 3 (phases 1–3)
- **Session**: fresh
- **Base**: `5d52e75f4753dfc653e10d2c83d43eda59b04763` (Progress, Phase 2)
- **Head**: `3ce065ad0adfbd5b1331cf98a1ced485840e4284`
- **Worktree**: excluded
- **Checks ran at**: `3ce065ad0adfbd5b1331cf98a1ced485840e4284` (temporary checkout with a disposable Supabase project on separate ports)
- **Manual acceptance**: 0 of 1 confirmed — pending: 3.5
- **Date**: 2026-12-12
- **Verdict**: NEEDS ATTENTION
- **Findings**: 0 critical, 1 warning, 0 observations

## Verdicts

| Dimension           | Verdict |
| ------------------- | ------- |
| Plan Adherence      | FAIL    |
| Scope Discipline    | PASS    |
| Safety & Quality    | WARNING |
| Architecture        | PASS    |
| Pattern Consistency | PASS    |
| Success Criteria    | PASS    |

## Findings

### F1 — Cleanup can overwrite a newer job message

- **Severity**: ⚠️ WARNING
- **Impact**: 🏃 LOW — quick decision, with a narrow fix
- **Dimension**: Plan Adherence
- **Location**: `supabase/migrations/20261212120000_scrub_legacy_job_error_messages.sql:68`
- **Detail**: The candidate query selects the sentence from the row's earlier version. The final update checks only the ID. If it waits on another writer, the row can still qualify after its code and message have changed. In a separate scratch database, two overlapping cleanup calls both reported rewriting the same synthetic row. In a second probe, a concurrent update stored the `canceled` code and its matching sentence. The cleanup replaced that sentence with “Cloud processing failed.” The plan requires the stored sentence to match the row's code and already-clean rows to be left untouched. [PostgreSQL’s Read Committed rules](https://www.postgresql.org/docs/17/transaction-iso.html#XACT-READ-COMMITTED)
- **Fix**: Carry the candidate's original code and message into the update and require both still to match, using a null-safe code comparison. Add a two-session regression case. The scratch probe with those guards returned zero for the overlapping cleanup and preserved the newer cancellation message.
- **Decision**: FIXED — Fix; the UPDATE now also requires `error_code` and `error_message` to be unchanged from the candidate (`is not distinct from`), plus a new two-session test, (3c) in `tests/jobs.rls.test.ts`. That test failed against the old function (the concurrent `canceled` sentence was overwritten with “Cloud processing failed.”) and passes with the guards. With the patched function applied locally, `npm test` passed 809/809, and typecheck, lint (0 errors, 102 warnings as before) and format:check exited 0. Siblings: none (searched `supabase/migrations/` for other `update … as … from <cte>` statements; this is the only one; the Phase 2 writers in TypeScript write code-only by id with status guards). Reopened: none (all Manual rows were already pending).

## Review Notes

- **Bookkeeping in diff**: `change.md`, `plan.md`, `conduct/phase-2-summary.md`, `conduct/triage-impl-review-phase-2-5d52e75.md`, `conduct/usage.md`, and `reviews/impl-review-phase-2-5d52e75.md` under `context/changes/cloud-error-message-leak/`.
- The phase commit also contains the Phase 2 triage changes to the scrubbers, Replicate classification and diagnostics, and their tests. The Phase 2 report's final round covered those edits. This review checked their interaction with the cleanup and found no change to the record sentences or the code-only writes.
- Excluded local path: `context/changes/cloud-error-message-leak/conduct/phase-3-summary.md`. The later closeout commit only updated `plan.md` and `change.md`.
- The lesson selector matched 37 of 41 entries. The permission review verified the service role's explicit table privileges and the function's separate execution grants.
- **3.1** `npm test` exited 0. Vitest reported 808 tests passed across 41 files, including both new cleanup cases through the local Data API.
- **3.2** `npm run typecheck` exited 0 with no diagnostics.
- **3.3** `npm run lint` exited 0 with 0 errors and the 102 warnings already recorded in the Phase 2 review.
- **3.4** `npm run format:check` exited 0 and reported that all matched files use Prettier code style.
- The acceptance script exited 0 and reported 3.5 pending. The production cleanup and final row count remain part of that acceptance check. The plan's ten-minute drain exceeds the published worker limits. [Supabase Edge Function limits](https://supabase.com/docs/guides/functions/limits#runtime-limits)
- **Mutation check**: The cleanup changes the historical error text and adds no change to the behaviors named in the test plan's risk map. Stryker also does not target SQL migrations in this repository. The two-session probe directly exercised the migration's write behavior.

## Re-review 2 (2026-12-12)

- **Scope**: Phase 3 (phases 1–3)
- **Session**: fresh
- **Base**: `3ce065ad0adfbd5b1331cf98a1ced485840e4284` (previous round)
- **Head**: `429a92273f1f3118e20fed6b54907aa369063aa2`
- **Worktree**: included(`supabase/migrations/20261212120000_scrub_legacy_job_error_messages.sql`, `tests/jobs.rls.test.ts`)
- **Checks ran at**: `429a92273f1f3118e20fed6b54907aa369063aa2` plus the included worktree changes
- **Manual acceptance**: 0 of 1 confirmed — pending: 3.5
- **Verdict**: APPROVED
- **Findings**: 0 critical, 0 warnings, 0 observations
- **Closes**: F1
- **Notes**: Bookkeeping in diff: `context/changes/cloud-error-message-leak/change.md`, `context/changes/cloud-error-message-leak/plan.md`. Excluded local changes: `change.md`, `conduct/usage.md`, `conduct/phase-3-summary.md`, `conduct/triage-impl-review-phase-3-3ce065a.md`, and this report. The candidate code and message are both checked against the current row; the two-session regression covers the concurrent writer. The local database function matched the patch. `npm test` passed 809 tests across 41 files, including 3c; the first attempt lacked `SUPABASE_KEY` and did not run integration tests. `npm run typecheck`, `npm run lint`, and `npm run format:check` exited 0; lint reported 102 warnings. Acceptance-state script exited 0; 3.5 remains pending. Mutation check skipped: the changed cleanup does not implement a mapped risk and Stryker does not target SQL migrations. Applicable lessons: 37 of 41 entries.

None.
