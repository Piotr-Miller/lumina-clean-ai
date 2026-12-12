<!-- IMPL-REVIEW-REPORT -->

# Implementation Review: Cloud error message leak

- **Plan**: `context/changes/cloud-error-message-leak/plan.md`
- **Scope**: Phase 1 (phases 1–3)
- **Session**: fresh
- **Base**: `11bbce199892182488dee6ad6806fc4139c11538` (merge-base with `origin/master`)
- **Head**: `fb2183d6ea1d0ca266ce0848619b6b264d06d04d`
- **Worktree**: included(`context/changes/cloud-error-message-leak/plan.md`, Progress and acceptance only)
- **Checks ran at**: `fb2183d6ea1d0ca266ce0848619b6b264d06d04d` (format verified in a clean temporary checkout)
- **Manual acceptance**: 1 of 1 confirmed
- **Date**: 2026-12-12
- **Verdict**: APPROVED
- **Findings**: 0 critical, 1 warning, 0 observations

## Verdicts

| Dimension           | Verdict |
| ------------------- | ------- |
| Plan Adherence      | PASS    |
| Scope Discipline    | PASS    |
| Safety & Quality    | WARNING |
| Architecture        | PASS    |
| Pattern Consistency | PASS    |
| Success Criteria    | PASS    |

## Findings

### F1 — Catch-up coverage misses a dropped failure code

- **Severity**: ⚠️ WARNING
- **Impact**: 🔎 MEDIUM — real tradeoff; pause to reason through it
- **Dimension**: Safety & Quality
- **Location**: `src/components/hooks/useCloudJob.ts:229`
- **Detail**: Test plan risk #6 covers terminal state arriving before the Realtime subscription is ready. Phase 1 changes the catch-up projection and folds `row.error_code` into state at line 234 (plan, Phase 1 §3 and research §1). Stryker found no unit coverage for that read, including mutations that empty the projection or skip applying the row. The north-star browser spec can receive success through either delivery path. The stall spec can get its copy from the local timer. Phase 2 acceptance 2.9 expects generic copy for `start_failed`, which also appears when the code is missing. A dropped code can silently replace actionable copy such as the moderation explanation for a fast failure that arrives before subscription.
- **Fix**: Add a check to Phase 2 verification that delivers an already-failed row through the catch-up read and asserts the exact code-specific copy, using `moderation_blocked` as the fixture.
  - Strength: Checks the user-visible result of forwarding the code through the actual read path.
  - Tradeoff: The fixture must control subscription timing so a pushed UPDATE cannot satisfy the assertion.
  - Confidence: HIGH — the current assertions all allow the catch-up read to lose the failure code.
  - Blind spot: This check exercises the catch-up path. The pushed-UPDATE path needs its own case if both delivery paths are tested.
- **Decision**: FIXED — Fix differently: the column list (`JOB_SNAPSHOT_COLUMNS`) and the row → status/resultPath/errorCode mapping (`toJobSnapshot`) moved into `cloud-job-decisions.ts` and now serve both the catch-up read and the Realtime handler; `tests/cloud-job-decisions.test.ts` pins that the columns include `error_code` (and not `error_message`) and that an already-failed `moderation_blocked` row yields the moderation copy. Mutants that skip the read or the apply in the hook's async wiring stay uncovered by unit tests (browser-level only). Checks: typecheck exit 0, eslint exit 0, vitest 52/52 in the file. siblings: src/lib/services/replicate-webhook.ts, cancel.handler.ts, photo-job.service.ts n/a (they write `error_code`, they do not read a row for display; `useCloudJob.ts` holds the only client `from("jobs")` read); reopened: 1.5

## Review Notes

- **Bookkeeping in diff**: `context/changes/cloud-error-message-leak/change.md`, `context/changes/cloud-error-message-leak/conduct/usage.md`, `context/changes/cloud-error-message-leak/plan-brief.md`, `context/changes/cloud-error-message-leak/plan.md`, `context/changes/cloud-error-message-leak/research.md`, `context/changes/cloud-error-message-leak/reviews/plan-review.md`.
- **Excluded local path**: `context/changes/cloud-error-message-leak/conduct/phase-1-summary.md` (untracked). The working-directory format check exited 1 with a warning for that file alone. The rerun on the committed tree passed.
- Read all 37 of 41 ledger entries tagged for implementation review.
- The four planned implementation files match their contracts. The union contains all 11 codes, the display map is exhaustive and own-property guarded, and both row delivery paths supply `error_code`. The RGBA action reads `input_has_alpha`. The Phase 2 writer supplies that code before the combined change ships.
- **1.1** `npm run typecheck` — exit 0, `tsc --noEmit` produced no diagnostics.
- **1.2** `npm run lint` — exit 0, `0 errors, 102 warnings`. The output reported no warnings in the four implementation files.
- **1.3** `npm run test:unit` — exit 0, `40` files and `676` tests passed, including all `49` tests in `cloud-job-decisions.test.ts`. The Phase 1 conduct summary records the prior red run.
- **1.4** `npm run format:check` — exit 0 at the recorded commit, `All matched files use Prettier code style!`.
- **1.5** `acceptance-state.sh` exited 0 and returned `current` at `fb2183d6ea1d0ca266ce0848619b6b264d06d04d` for the comments in both hook files.
- **Scoped mutation check**: Stryker exited 0. Risk #1 maps to the terminal failure display and timeout copy (research §§1 and 6). Risk #6 maps to the hook's catch-up read (Phase 1 §3). The run covered the map and display decision in `cloud-job-decisions.ts` and the snapshot wiring in `useCloudJob.ts`. It killed 18 mutants. The one surviving display mutant removed the null guard, which preserves the generic fallback at runtime because the map lacks an own `null` key. Seven catch-up mutants had no coverage. The empty projection and skipped read or apply operations demonstrate the gap in F1. The other mutations altered query identifiers or the existing absent-row guard and add no separate Phase 1 finding.
- The Phase 2 and 3 acceptance checks are outside this review. Browser tests were inspected for coverage and were not run.

## Re-review 2 (2026-12-12)

- **Scope**: Phase 1 (phases 1–3)
- **Session**: fresh
- **Base**: `fb2183d6ea1d0ca266ce0848619b6b264d06d04d` (round 1 Head)
- **Head**: `fb2183d6ea1d0ca266ce0848619b6b264d06d04d`
- **Worktree**: included(`src/components/hooks/cloud-job-decisions.ts`, `src/components/hooks/useCloudJob.ts`, `tests/cloud-job-decisions.test.ts`, `context/changes/cloud-error-message-leak/plan.md`, `context/changes/cloud-error-message-leak/change.md`)
- **Checks ran at**: `fb2183d6ea1d0ca266ce0848619b6b264d06d04d` (temporary checkout with the included edits)
- **Manual acceptance**: 0 of 1 confirmed — pending: 1.5
- **Verdict**: APPROVED
- **Findings**: 0 critical, 0 warnings, 0 observations
- **Closes**: F1
- **Notes**:
  - **Bookkeeping in diff**: `context/changes/cloud-error-message-leak/plan.md` and `context/changes/cloud-error-message-leak/change.md` record the Phase 1 commit and reopened acceptance.
  - **Excluded local paths**: `context/changes/cloud-error-message-leak/conduct/usage.md`, `context/changes/cloud-error-message-leak/conduct/phase-1-summary.md`, `context/changes/cloud-error-message-leak/conduct/triage-impl-review-phase-1-fb2183d.md`, and `context/changes/cloud-error-message-leak/reviews/impl-review-phase-1-fb2183d.md` as a source of implementation changes. The last file supplied the prior review and triage decision.
  - Read 37 of 41 ledger entries applicable to implementation review. All six review dimensions passed for the incremental scope.
  - **F1**: The catch-up query uses `JOB_SNAPSHOT_COLUMNS` and both the query response and the Realtime UPDATE use `toJobSnapshot`. The hook stores the mapped failure code and leaves the existing subscription, watchdog, and terminal guards in place. The regression test exercises a failed `moderation_blocked` row through the mapping and display decision. A separate success case checks the result path.
  - **1.1** `npm run typecheck` exited 0 with no TypeScript diagnostics.
  - **1.2** `npm run lint` exited 0 with 0 errors and the same 102 warnings as round 1.
  - **1.3** `npm run test:unit` exited 0. Vitest reported 40 files and 679 tests passed, including 52 in `cloud-job-decisions.test.ts`.
  - **1.4** `npm run format:check` exited 0. Prettier reported “All matched files use Prettier code style!”
  - **1.5** `acceptance-state.sh` exited 0 and returned `pending` for the two hook files.
  - **Scoped mutation check**: Risk #6 maps to the catch-up read and terminal snapshot handling in Phase 1 §3. Stryker exited 0. It killed both tested snapshot-mapping mutants and reported 33 hook-level mutants with no unit coverage. The uncovered cases affect the existing watchdog guards, query and subscription setup, and applying asynchronous updates. The owner selected the narrower projection and mapping tests in F1 triage. The review verified the hook call sites by inspection. Browser delivery timing remains unverified by this run.
  - **Projection negative controls**: Stryker's static-mutant setting left the column literal untested by mutation. In a separate temporary checkout, the projection test failed at line 313 after removing `error_code` and at line 314 after adding `error_message`. The original projection passed after restoration.

None.
