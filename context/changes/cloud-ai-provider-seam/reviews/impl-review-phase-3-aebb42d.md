<!-- IMPL-REVIEW-REPORT -->

# Implementation Review: Cloud AI Provider Seam Implementation Plan

- **Plan**: context/changes/cloud-ai-provider-seam/plan.md
- **Scope**: Phase 3 (phases 1–5)
- **Session**: fresh — this review ran in a separate subagent session, not the session that built the code
- **Base**: 927b48611129c2998a4e69405fc2a8a5613e5671 (previous phase's commit)
- **Head**: aebb42d1e1f33b806498d317863bb37b7cc9f7ed
- **Worktree**: excluded (context/changes/cloud-ai-provider-seam/plan.md — Progress SHA write-back, bookkeeping)
- **Checks ran at**: aebb42d (HEAD; the only local change is the bookkeeping plan.md)
- **Manual acceptance**: 0 of 1 confirmed — pending: 3.6
- **Date**: 2026-12-04
- **Verdict**: APPROVED
- **Findings**: 0 critical, 1 warning, 2 observations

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

### F1 — A failed failure write is captured but never flushed

- **Severity**: ⚠️ WARNING
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Safety & Quality
- **Location**: supabase/functions/enhance/start-core.ts:211-221 (and `writeFailure`, :93-99)
- **Detail**: The `runPipeline` catch captures the error, calls `deps.flush()` (:214), and only then calls `writeFailure` (:216). When `markFailed` throws, `writeFailure` captures that exception (:97), but nothing flushes it afterwards. The plan requires the sync task to "write the failure, and `await Sentry.flush`", and `index.ts:302-303` explains why: the isolate can be frozen right after the response, which drops an unsent event. Scenario: a sync provider (Sunburst, next change) fails after the claim, and the processing-only write fails during a database blip. The row stays `processing` until the 300 s watchdog fires. The one event that says why can be dropped, and no HTTP 500 reaches anyone, because the 202 has already gone out. This is the silent-stall class behind Risk #1 and the lesson "A best-effort integration that degrades silently is indistinguishable from a working one". The async path has the same gap, but its 500 response is still a signal. Old `/start` swallowed this error entirely, so the new code is already an improvement.
- **Fix**: Flush once more after `writeFailure` in the `runPipeline` catch, or flush inside `writeFailure`'s own catch. Add a start-core test in which `markFailed` throws and the flush count increases afterwards.
- **Decision**: FIXED (owner, 2026-12-04) — the `runPipeline` catch now captures, writes the failure, then flushes, so a failed write's own event is sent. Test: "a failure write that throws is still flushed to Sentry"; deliberate break (flush removed) turned it red.

### F2 — Early-failure answers can overrun the 2 s trigger target

- **Severity**: 💡 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Safety & Quality
- **Location**: supabase/functions/enhance/start-core.ts:108-115, :127-132
- **Detail**: The lookup aborts at 1500 ms. Before the 503, though, the timeout path runs an unbounded failure write and then `flush()` (`Sentry.flush(2000)`, index.ts:305). The unknown-provider 500 does the same. A lookup that times out at 1.5 s therefore answers at about 1.5 s + one DB write + up to 2 s. Under a 2000 ms pg_net limit, `net._http_response` then records a timeout rather than the 503. The job outcome does not change: the queued-only write was already issued, and the 30 s queued watchdog backs it up. Only the trigger-side evidence is lost. The 1500 ms headroom applies to the read, not to the whole answer. Also note, as planned rather than as a defect: a Bread job whose lookup takes more than 1.5 s now fails `start_failed`, where the old `/start` would have waited.
- **Fix**: Give the 503/500 failure write a short deadline, and either skip the flush before answering or move it into `waitUntil`. Alternatively, record in the plan that only the 202 path is bound by the target.
- **Decision**: FIXED (owner, 2026-12-04) — the lookup-failure 503 and unknown-provider 500 answer at once; their queued-only failure write and the flush run in `waitUntil` (`failInBackground`). Test: "early-failure answers never wait on the failure write" with a never-answering `markFailed`; deliberate break (awaiting the write) turned it red.

### F3 — Registry lookup is open to prototype keys

- **Severity**: 💡 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Safety & Quality
- **Location**: supabase/functions/enhance/start-core.ts:126; supabase/functions/enhance/index.ts:582; supabase/functions/enhance/providers.ts:184
- **Detail**: `deps.registry[found.provider]` indexes a plain object literal. A provider value such as `constructor` or `toString` returns `Object.prototype` members instead of `undefined`, so the "unknown provider → `start_failed` naming it" branch is skipped. `mode` is then `undefined`, which takes the async branch. `prepare` is absent, so signing and the **claim** run, and then `start` throws a TypeError. The job is counted and fails with a generic message. Today this cannot happen, because the `cloud_paths.provider` CHECK allows only `replicate`. Sunburst's delivery will widen that CHECK.
- **Fix**: Look up with `Object.hasOwn(registry, id) ? registry[id] : undefined`, or build `PROVIDERS` as a `Map` or with `Object.create(null)`. Do the same at the `/cancel` lookup.
- **Decision**: FIXED (owner, 2026-12-04) — `resolveProvider` in `providers.ts` looks up own keys only (`Object.hasOwn`), used by `/start` and `/cancel`. Test: `constructor`, `toString`, `__proto__` and `hasOwnProperty` fail as unknown with no claim; deliberate break (plain index) turned it red.

## Review Notes

- **Bookkeeping in diff**: context/changes/cloud-ai-provider-seam/plan.md, context/changes/cloud-ai-provider-seam/change.md
- **Session**: this review ran in a separate subagent session, not in the session that implemented Phase 3. It shares none of the builder's context.
- **Plan drift**: every planned item is present and matches its intent: `providers.ts` (interface, Replicate provider, the owner-approved `prepare` hook), `complete.ts` (per-attempt bucket-relative key, read-back on a thrown write, `indeterminate` keeps the object), `start-core.ts` (bounded 1500 ms read, queued-only before the claim and processing-only after it, F2 compensation with the returned id, sync 202 plus `waitUntil`), thin routes in `index.ts`, and `/cancel` dispositions. Every test case the plan lists for `start-core.test.ts` and `complete.test.ts` exists. The `markJobFailed` `fromStatus` argument and its `src/types.ts` field are the plan's option for F12 ("an explicit expected-status argument"). `ProviderStartDeps.sourceUrl` is a small design addition that is consistent with the `prepare` decision.
- **Automated checks (at aebb42d)**:
  - 3.1 `deno check --config supabase/functions/enhance/deno.json supabase/functions/enhance/` — exit 0.
  - 3.2 `deno test …` — exit 0, 56 passed (13 steps), 0 failed.
  - 3.3 `npm run test:unit` — exit 0, 35 files / 586 tests passed.
  - 3.4 `npm run test:e2e` — exit 0, 10 passed. The first attempt failed in `auth.setup.ts` because `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` were not exported in the reviewer's shell. That is environmental. It was rerun with both exported from `npx supabase status -o env`, with no other change. The locally served function has `CLOUD_PIPELINE_ENABLED=false`, so E2E exercised the new `/callback` → `completeJobWithResult` path (per-attempt key, browser read as owner), but **not** the new `/start` core.
  - 3.5 `npm run typecheck` — exit 0. `npm run lint` — exit 0 (0 errors, 102 warnings).
- **Untested in a real runtime**: no automated run drove the new `/start` (`readJobWithProvider` and the provider registry) against the live stack. A read-only REST query with the same embed (`select=…,cloud_paths!inner(provider)`) resolved without error locally. Manual row 3.6 is the end-to-end proof.
- **Mutation check**: Risk #5 (source deleted on a failed job) maps to the `markJobFailed` `fromStatus` guard in `src/lib/services/photo-job.service.ts`. Scoped Stryker run: `--mutate src/lib/services/photo-job.service.ts:302-325`, score 91.3%. The two survivors are `data?.[0]` → `data[0]` optional-chaining mutants, which are equivalent in practice (data is null only together with an error). They are not findings. The Edge modules are outside Stryker's Vitest scope.
- **Lessons**: 37 of 41 ledger entries apply to impl-review. The most relevant priors were "best-effort integration that degrades silently" (F1), "async fire-and-forget enqueue needs a client-side timeout backstop", "insert-triggered webhook can outrace the upload" (signing stays pre-claim), and "admission gate must be one guarded write" (the marker is set in the claim UPDATE: `claimJobForProcessing`).
- **Manual acceptance**: 3.6 is pending. 2.6 was reopened by this phase's `markJobFailed` change, as recorded in change.md Notes. It is outside this scope and is still pending.
