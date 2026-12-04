<!-- IMPL-REVIEW-REPORT -->

# Implementation Review: Cloud AI Provider Seam Implementation Plan

- **Plan**: context/changes/cloud-ai-provider-seam/plan.md
- **Scope**: full
- **Session**: fresh
- **Base**: 43b75d22a344b1bb243d8e6c6808a6b240a338f2 (merge-base)
- **Head**: ac9834a7900801723e2e07d05bb4bf9b6407292c
- **Worktree**: excluded (clean at review start)
- **Checks ran at**: ac9834a7900801723e2e07d05bb4bf9b6407292c (HEAD)
- **Manual acceptance**: 5 of 6 confirmed — pending: 5.3
- **Date**: 2026-12-04
- **Verdict**: APPROVED
- **Findings**: 0 critical, 0 warnings, 1 observation

## Verdicts

| Dimension           | Verdict              |
| ------------------- | -------------------- |
| Plan Adherence      | PASS                 |
| Scope Discipline    | PASS                 |
| Safety & Quality    | PASS (1 observation) |
| Architecture        | PASS                 |
| Pattern Consistency | PASS                 |
| Success Criteria    | PASS                 |

## Findings

### F1 — `/cancel` lets a failed job read escape as an unhandled 500

- **Severity**: 🔍 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Safety & Quality
- **Location**: supabase/functions/enhance/index.ts:578
- **Detail**: `handleCancel` now calls `readJobWithProvider` with a 30 s abort, without a try/catch, before it checks the token. When that read throws (a database error, the abort, or the inner join finding no path), the exception leaves the route. `Deno.serve` then answers a generic 500. The Edge Function captures nothing in Sentry, because capture here is manual. The prediction is not stopped and keeps billing. The Worker's `cancel.handler.ts:80-92` logs the non-OK answer with `console.error` and moves on, so the miss is visible only in Worker logs. Before this change, `getJobById` could throw in the same way, so the gap is mostly pre-existing. The change moved the read ahead of the no-token return and added two new ways for it to throw. The lesson "A best-effort integration that degrades silently…" asks this branch to say what failed and what it costs.
- **Fix**: Wrap the read in try/catch. On error, `console.warn` that the prediction of job `<id>` was NOT stopped and keeps billing, call `Sentry.captureException` (`operation: "job.lookup"`), `await Sentry.flush(2000)`, and answer 200 `{canceled:false}`, as the other best-effort branches do.
- **Decision**: FIXED — Fix now; `handleCancel` wraps the job read in try/catch: warn that the prediction was NOT stopped and keeps billing, `Sentry.captureException` (`enhance.cancel` / `job.lookup`), flush, 200 `{canceled:false}`. `deno check`, `deno test` (59 passed) and `prettier --check` exit 0. siblings: `/callback` `getJobById` (index.ts:410) n/a (inside the route's try, whose catch captures and flushes), `/start` read n/a (`runStart` catches and fails the job queued-only); reopened: 3.6

## Review Notes

- **Bookkeeping in diff**: context/changes/cloud-ai-provider-seam/ (change.md, plan.md, plan-brief.md, research.md, evaluations/waituntil-probe.md, reviews/*), context/foundation/roadmap.md
- **Prior rounds**: this is the first full-scope review. Four phase reports exist (`impl-review-phase-1-de255ec.md` … `impl-review-phase-4-ad5fab3.md`), and every finding in them is FIXED. The fixes are on this branch: Phase 1 runner guards, Phase 2 wording sweep, `flipToProcessing` marker, and the predicate truth table, Phase 3 flush order, `failInBackground`, and `resolveProvider`, and Phase 4 `mvp-check-report.md` notes, the Pending entry, and the `created_at` window. Those points were not re-found here.
- **Plan drift**: every planned item is present and matches its intent. That covers the migration (same RPC signatures, grants and lock key, three-clause predicate at all three sites, no backfill), `claimJobForProcessing` writing `provider_called_at` in the claim UPDATE, `markJobSucceeded` no longer nulling the id, `markJobFailed` `fromStatus` (F12), the read-only provider in the panel, `providers.ts` (interface plus the owner-approved `prepare` hook), `complete.ts` (per-attempt bucket-relative key, read-back on a thrown write, `indeterminate` keeps the object), `start-core.ts` (1500 ms bounded read, queued-only before the claim and processing-only after it, compensation cancel with the returned id, sync 202 plus `waitUntil`), thin routes, Phase 4 pointers, and the Phase 5 production record.
- **Unplanned files**: `context/mvp-check-report.md`, `context/foundation/test-plan.md`, `tests/README.md`, `scripts/spikes/d1-retention-check.ts`, `src/lib/enhance-strings.ts`, `src/lib/services/cloud-create-job.handler.ts`, `src/lib/services/replicate-webhook.ts`, and `tests/e2e/helpers/replicate-stub.ts`. Each one comes from an owner-approved triage decision (phase 2 F1/F2, phase 4 F1) or from the Phase 4 sweep. None of them is a finding.
- **Behaviour note, planned**: Bread now also passes through the 1500 ms bounded read. A database read slower than that fails a Bread job with `start_failed` and returns 503 `lookup_unavailable`, where the old route waited without a limit. The plan chose this for both modes (Critical Implementation Details). It is recorded so the delivery change does not mistake it for a regression.
- **Automated checks run here**: `npm run typecheck`, `npm run lint`, `npm run format:check`, `npm run check:skills` all exit 0. `npm run test:unit` exits 0 (35 files, 586 tests). `deno check --config supabase/functions/enhance/deno.json supabase/functions/enhance/` exits 0. `deno test` over the same directory exits 0 (59 passed, 13 steps), with Deno 2.9.8 at `~/.deno/bin`.
- **Not re-run**: 2.1 `npx supabase db reset`, 2.2 the integration suite and 3.4 `npm run test:e2e`. All three write to the local database, and the review was not authorized to wipe it. Their evidence is the phase commits `5a70052` and `aebb42d`. The `CI` run 47400588114 on `ac9834a` covers `integration` and `e2e`; it was still in progress when this review was written. 5.1 is `(paid)` and was not run. Its artifact, `context/foundation/production-config.md` § "Provider seam marker — rollout", records the 2026-12-04 18:37 UTC apply, the dry run, and a read-back of the provider, `paused`, both function definitions, the index, and the old-versus-new predicate counts.
- **Manual acceptance**: 1.4, 2.6, 3.6, 4.3 and 5.2 are `current` per `acceptance-state.sh`. 5.3 (the `deploy` run for the merge commit) is pending until PR #387 merges.
- **Mutation check**: not re-run. Risk #3 (counted-job scope) and Risk #5 (source deleted on a failed job) map to `claimJobForProcessing`, `markJobSucceeded` and `markJobFailed` in `src/lib/services/photo-job.service.ts`. Scoped Stryker runs on those exact line ranges are recorded in the Phase 2 report (13/14 killed) and the Phase 3 report (91.3%). The file has not changed since `475515a`.
- **Lessons**: 37 of 41 ledger entries apply to impl-review. The ones that weighed most were the two admission-gate entries, "Writing a fact into its canonical home…", "A best-effort integration that degrades silently…" (F1), "Async fire-and-forget enqueue needs a client-side timeout backstop", and "An insert-triggered DB webhook can outrace the client's later upload".
