<!-- IMPL-REVIEW-REPORT -->

# Implementation Review: GPT-Image-2.6 Sunburst Delivery Implementation Plan

- **Plan**: context/changes/gpt-image-26-sunburst-delivery/plan.md
- **Scope**: Phase 1 (phases 1–7)
- **Session**: fresh
- **Base**: 005abf1ad8412a56e12b3fe09ba0898874d1ce8a (merge-base)
- **Head**: e0f58081d1e4da6ac3d7e5c73be002b7c2de8a0f
- **Worktree**: included(context/changes/gpt-image-26-sunburst-delivery/plan.md)
- **Checks ran at**: e0f58081d1e4da6ac3d7e5c73be002b7c2de8a0f
- **Manual acceptance**: 0 of 1 confirmed — pending: 1.4
- **Date**: 2026-12-05
- **Verdict**: NEEDS ATTENTION
- **Findings**: 0 critical, 1 warning, 0 observations

## Verdicts

| Dimension           | Verdict |
| ------------------- | ------- |
| Plan Adherence      | FAIL    |
| Scope Discipline    | PASS    |
| Safety & Quality    | PASS    |
| Architecture        | PASS    |
| Pattern Consistency | PASS    |
| Success Criteria    | PASS    |

## Findings

### F1 — The seed test overwrites the migration defaults before asserting them

- **Severity**: ⚠️ WARNING
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Plan Adherence
- **Location**: tests/jobs.rls.test.ts:1552
- **Detail**: Phase 1 case (b) calls for checking the state that the migration leaves behind. Before the test reads either row, the top-level `beforeEach` calls `applyPolicy` (lines 190–203). That fixture disables Sunburst, clears its active flag, writes the expected estimate and caps, and makes Bread active. As a negative control I set Sunburst to enabled, 9/day, 90/month and $0.4200 in the disposable database. The targeted seed test still passed. CI could therefore miss incorrect starting limits or an enabled Sunburst path.
- **Fix**: Capture the freshly migrated Bread and Sunburst rows before the first policy fixture writes to them and have case (b) assert that snapshot.
- **Decision**: FIXED — the review's fix, applied 2026-12-05 by /rune-implement after the owner reported the review done: a file-level `beforeAll` captures the Bread and Sunburst rows before `applyPolicy` first writes them, and case (b) asserts that snapshot. Negative control (Sunburst enabled, 9/day, 90/month, $0.4200 on the local stack): case (b) red; after `supabase db reset`: 84/84 green, twice on the same stack.

## Review Notes

- **Bookkeeping in diff**: context/changes/gpt-image-26-sunburst-delivery/change.md, context/changes/gpt-image-26-sunburst-delivery/plan-brief.md, context/changes/gpt-image-26-sunburst-delivery/plan.md, context/changes/gpt-image-26-sunburst-delivery/research.md, context/changes/gpt-image-26-sunburst-delivery/reviews/plan-review.md
- The sole worktree change at review start adds the Phase 1 Progress SHAs. The change remains `implementing`. The review selected 37 of 41 lesson entries by their stage tags.
- **1.1** `npx supabase db reset --local` passed (exit 0). The disposable stack reported `Applying migration 20261205120000_sunburst_path_and_pilot_bypass.sql` and `Finished supabase db reset on branch main.` The stack used a separate project ID and ports.
- **1.2** `npx vitest run tests/jobs.rls.test.ts` passed (exit 0). Vitest reported `Test Files 1 passed (1)` and `Tests 84 passed (84)`. It exercised the seven-key PostgREST call, the function grants, the path mismatch, and concurrent admission at the last count and budget slots.
- **1.3** `npm run typecheck` passed (exit 0). `tsc --noEmit` emitted no TypeScript diagnostics.
- **1.4** Owner confirmation of the migration header is pending. The acceptance script returned `1.4 pending`.
- The migration uses `p_bypass_pause is not true` so an explicitly null flag also respects the pause. The predecessor comparison confirmed the same advisory lock, counted-job predicate, cap and budget checks, and insert.
- **Mutation check**: Risk #3 maps to the guarded write in this migration via Phase 1 and the test plan. The installed Stryker instrumenter has no SQL parser and the configured runner excludes the live RLS suite. A direct instrumenter check returned `No parser registered for .sql!`. The existing concurrent count and budget tests passed. The manual seed negative control returned exit 0 with one test passed and exposed F1.
