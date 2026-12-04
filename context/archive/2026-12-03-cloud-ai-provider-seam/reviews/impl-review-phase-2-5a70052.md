<!-- IMPL-REVIEW-REPORT -->

# Implementation Review: Cloud AI Provider Seam Implementation Plan

- **Plan**: [plan.md](../plan.md)
- **Scope**: Phase 2 (phases 1–5)
- **Session**: fresh (a different session from the one that implemented Phase 2)
- **Base**: `7219a37f6b72f77d89b4b0b2bc6bddee23928aa7` (Progress: the previous phase's last commit, parent of the Phase 2 commit)
- **Head**: `5a70052b33ade7045b26229c2b893bfe3ac5f51b`
- **Worktree**: excluded (`context/changes/cloud-ai-provider-seam/plan.md` holds the uncommitted Progress SHA write-back and the 2.6 acceptance; bookkeeping, not review subject)
- **Checks ran at**: `5a70052b33ade7045b26229c2b893bfe3ac5f51b` (equal to `HEAD`)
- **Manual acceptance**: 1 of 1 confirmed (`2.6 current` at `5a70052b`, per `acceptance-state.sh`)
- **Date**: 2026-12-04
- **Verdict**: APPROVED
- **Findings**: 0 critical, 1 warning, 2 observations

## Verdicts

| Dimension           | Verdict                  |
| ------------------- | ------------------------ |
| Plan Adherence      | WARNING (F1)             |
| Scope Discipline    | PASS                     |
| Safety & Quality    | PASS                     |
| Architecture        | PASS                     |
| Pattern Consistency | PASS (1 observation, F2) |
| Success Criteria    | PASS (1 observation, F3) |

Phase 2 does what the plan specifies. The migration changes only the counted-job predicate in all three places. A rolled-back re-apply from the pre-migration schema succeeds. The marker rides in the claim's own UPDATE, and the Edge Function uses that same shared helper after every check that can fail without billing. The integration suite (74), unit suite (584), typecheck and lint pass. The one warning concerns stale prose that the planned Phase 4 sweep cannot reach.

## Findings

### F1 — Code comments and owner copy still state the id-only counted-job rule, and Phase 4's sweep cannot reach them

- **Severity**: ⚠️ WARNING
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Plan Adherence
- **Location**: [`src/lib/services/photo-job.service.ts:380`](../../../../src/lib/services/photo-job.service.ts#L380)
- **Detail**: The doc comment on `sweepStalePendingJobsForOwner` (`:380-384`) still states the old predicate word for word: flipping "a pre-model abandoned row (`replicate_prediction_id IS NULL`) to `failed` releases its cap slot … since `admit_cloud_job` excludes `failed AND prediction_id IS NULL`". Since `5a70052` that is false for a stale `processing` row that the new `claimJobForProcessing` claimed before any prediction id was recorded. The sweep flips it to `failed`, but `provider_called_at` keeps it counted. That is the decided behaviour (plan § Definitions, "counted job"); the comment now asserts the opposite, in the same file Phase 2 edited 130 lines above. Phase 4 is the plan's pointer sweep, but its enumeration grep is `--include='*.md'` with the patterns `replicate_prediction_id|prediction id|counted job`. It therefore reaches no code comment and no UI copy, and it also misses `tests/README.md:102`, which writes "counted-job" with a hyphen plus "pre-model". Running that grep as written confirmed both gaps. A sweep of live files for the old wording (`pre-model|reached the model|never invoked Replicate`) finds these siblings:
  - [`cloud-create-job.handler.ts:146`](../../../../src/lib/services/cloud-create-job.handler.ts#L146): "flipping a pre-model abandoned row frees its cap slot".
  - [`CloudAdminPanel.tsx:592`](../../../../src/components/admin/CloudAdminPanel.tsx#L592): owner copy saying usage counts jobs "failed after reaching the model". The rule is now "failed after being claimed for the provider call", which also covers a call that never connected.
  - [`tests/README.md:102`](../../../../tests/README.md#L102).
  - [`context/foundation/test-plan.md:430`](../../../foundation/test-plan.md#L430).
  - The test title at [`tests/jobs.rls.test.ts:723`](../../../../tests/jobs.rls.test.ts#L723): its body was re-keyed on the marker, but the title still says "pre-model failures".
  - [`scripts/spikes/d1-retention-check.ts:164`](../../../../scripts/spikes/d1-retention-check.ts#L164): seeds a `processing` row with no id and says the cap excludes it "once failed".

  Not affected: `src/lib/enhance-strings.ts:152` ("may still count" is still true) and `context/mvp-check-report.md:31` (a dated historical report). Lesson applied: "Writing a fact into its canonical home leaves every pointer to it stale". Grep the old claim's words, not the new ones.

- **Fix**: Reword the passages above to the three-clause rule. A row claimed for the provider keeps counting when it fails or is swept. A row that fails before the claim, or a legacy row with neither marker nor id, releases its slot. Then widen Phase 4's enumeration to code and to the old wording, for example `git grep -n -i "pre-model\|reached the model\|never invoked replicate\|counted-job\|prediction_id is null" -- src supabase/functions tests scripts context/foundation ':!supabase/migrations'`.
- **Decision**: FIXED — Fix now; reworded src/lib/services/photo-job.service.ts (sweep doc comment), src/lib/services/cloud-create-job.handler.ts:146, src/components/admin/CloudAdminPanel.tsx:592 ("failed after being sent to the provider"), tests/README.md:102, context/foundation/test-plan.md:430, tests/jobs.rls.test.ts test titles (:723, :1704), scripts/spikes/d1-retention-check.ts (:11, :164); Phase 4 Contract widened to code and the old wording (owner decision 2026-12-04); siblings: AGENTS.md:20 and context/foundation/roadmap.md:417 n/a (planned Phase 4 pointers), src/lib/enhance-strings.ts:152 n/a ("may still count" stays true), context/foundation/test-plan.md:78 n/a ("counted-job scope" is rule-neutral); reopened: 2.6

### F2 — The E2E stub's processing flip no longer mirrors a real claimed row

- **Severity**: ℹ️ OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Pattern Consistency
- **Location**: [`tests/e2e/helpers/replicate-stub.ts:108`](../../../../tests/e2e/helpers/replicate-stub.ts#L108)
- **Detail**: `flipToProcessing` documents that it writes `model_version` "so a stubbed processing row mirrors a real one (S-11 telemetry), not an undocumented exception" (`:94-98`). Since `5a70052` a real claim also writes `provider_called_at` ([`photo-job.service.ts:248`](../../../../src/lib/services/photo-job.service.ts#L248)); the stub's update (`:108`) does not. No E2E spec asserts counting today, so nothing fails. The north-star and chroma specs do, however, drive rows that differ from production in the one column the counted-job predicate now keys on, which the helper's own contract says should not happen. Not a sibling: the old-code simulation at `tests/jobs.rls.test.ts:1328` leaves the marker out on purpose.
- **Fix**: Add `provider_called_at: new Date().toISOString()` to the stub's update payload and name it in the doc comment.
- **Decision**: FIXED — Fix now; flipToProcessing writes provider_called_at and documents it; siblings: tests/jobs.rls.test.ts processing inserts in the timeout/cancel/reaper suites n/a (route and reaper fixtures, not mirrors of a claimed row, no counting asserted), tests/jobs.rls.test.ts:1347 n/a (deliberate old-code simulation), scripts/spikes/phase3-callback-test.ts:107 n/a (historical spike; its row carries a prediction id and counts under either rule); reopened: none

### F3 — The old-versus-new predicate case evaluates its own literals, so it cannot detect a defect in the migration

- **Severity**: ℹ️ OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Success Criteria
- **Location**: [`tests/jobs.rls.test.ts:766`](../../../../tests/jobs.rls.test.ts#L766)
- **Detail**: The review-F10 case builds a 16-row truth table and counts it with `OLD` and `NEW` predicate strings declared inside the test (`:778-779`). It never reads a deployed predicate, so it passes whatever `admit_cloud_job`, `read_cloud_usage` or the index say: it proves boolean algebra on two literals. The next case (`:802-813`) pins the deployed definitions, but only checks that each clause is present (`toMatch(/provider_called_at IS NOT NULL/i)` and so on), not that the clauses are OR-combined. `status <> 'failed' and provider_called_at is not null or …` would pass it. Admission and usage semantics are covered by behaviour: `:756`, `:1271`, `:1282`, `:1306`, `:1328` and `:2072` all exercise the deployed functions, so the decided rule is protected there. The partial index predicate, which the planner must match textually (this review's EXPLAIN shows it does), is pinned only by that presence check.
- **Fix**: Read the deployed index predicate (`select pg_get_expr(indpred, indrelid) from pg_index where indexrelid = 'public.jobs_billable_created_at_idx'::regclass`) and use it as `NEW` in the same truth-table statement. The case then fails if the deployed predicate drifts from the decided one.
- **Decision**: FIXED — Fix now; NEW is read from pg_get_expr(indpred) of jobs_billable_created_at_idx and the truth table also pins new_count = 15; deliberate break (index re-created as `status <> 'failed' and provider_called_at is not null or replicate_prediction_id is not null`) turned this case red while the clause-presence case stayed green, restored green after; siblings: the clause-presence case n/a (kept as a cheap textual check; admission and usage are pinned behaviourally by the cases the finding lists); reopened: none

## Review Notes

- **Bookkeeping in diff**: context/changes/cloud-ai-provider-seam/change.md, context/changes/cloud-ai-provider-seam/plan.md
- **Session**: written as `fresh`, the skill's token for a reviewer that did not run `/rune-implement` on this scope. The commissioning brief called this "different".
- **Lessons**: 37 of 41 ledger entries apply to impl-review by their `Applies to` line. These weighed most: the two admission-gate entries ("one guarded write", including the DB-held-limits version), "Writing a fact into its canonical home…" (F1), "Revoke Supabase's blanket grants…", "Client-supplied jobId must route through owner-scoped mutations" and "A comment explaining why a defect exists…".
- **Plan drift**: every planned item matches.
  - Migration: `provider` with its default and CHECK; nullable `provider_called_at` with no backfill; both functions re-created with an unchanged signature, return type, grants and lock key `20260828140191`; the index dropped and re-created with the same predicate; `cloud_paths` grants and `update_cloud_path` untouched.
  - Helpers: the claim payload carries the marker, and `markJobSucceeded` omits the id when it is not given.
  - Admin panel: projection and read-only display.
  - Types: `PhotoJob.path_id` / `est_cost_usd` / `provider_called_at` and `CloudPathAdmin.provider`.
  - Tests: every listed case is present, plus one benign addition, the clause-presence case at `:802`.
- **Function bodies diffed** against `20261127120000`: they differ only in the predicate and in three comment blocks. The inline boundary notes ("`>=` so a cap of 0 rejects…", "equality admits") are gone from the live function text and survive only in `20261127120000`.
- **2.1, substituted evidence**: this review did not run `npx supabase db reset` unattended on the shared rootless-podman stack. A second Supabase DB container, `supabase_db_lumina-phase2-review-3jhqh9zz`, is also running and was not touched. The substitute evidence has three parts:
  - `npx supabase migration list --local` lists `20261204120000` as applied.
  - The migration re-applied cleanly (exit 0) inside `BEGIN … ROLLBACK` on `supabase_db_10x-astro-starter`, starting from the pre-migration shape (both columns dropped and the two-clause index restored first).
  - Read-back inside that transaction: `bread.provider = replicate`; the index definition is three-clause; both function definitions contain the marker clause; EXECUTE is granted only to `postgres` and `service_role`; and `EXPLAIN` shows `Index Only Scan using jobs_billable_created_at_idx` for the three-clause predicate.

  A literal fresh-stack reset remains the implementer's evidence at `5a70052`.

- **Automated criteria at `5a70052`**:
  - 2.2 `npx vitest run tests/jobs.rls.test.ts`: exit 0, 74 passed.
  - 2.3 `npm run test:unit`: exit 0, 35 files and 584 tests passed.
  - 2.4 `npm run typecheck`: exit 0.
  - 2.5 `npm run lint`: exit 0, 0 errors and 102 warnings, none in a Phase 2 file.
- **Manual 2.6**: `current`, accepted at `5a70052b`; the surface is unchanged since.
- **Grants**: `authenticated` holds only SELECT on `jobs` (`20260528120000:117`; insert revoked in `20260621185226`), so an owner cannot write or clear `provider_called_at`. The panel's `strictObject` update schema keeps `provider` out of every write. The panel's save body lists its fields explicitly.
- **Edge ordering**: `index.ts:26-36` imports `claimJobForProcessing` from `src/lib/services/photo-job.service.ts`. Today's `/start` runs the token check, source signing and `assertHttpsCallback` before the claim (`index.ts:302-344`), so with this phase Bread already writes the marker immediately before its billable call.
- **Mutation check**: fired. Risk #3 (counted-job scope) maps to `claimJobForProcessing` (it writes the marker the predicate counts) and `markJobSucceeded` (it no longer erases the id).
  - `npx stryker run --force --mutate "src/lib/services/photo-job.service.ts:186-211,src/lib/services/photo-job.service.ts:245-260"` produced 14 mutants: 13 killed, 1 survived.
  - The survivor is `data?.[0]` → `data[0]` at `:206`. That line predates Phase 2, and PostgREST never returns `data: null` without an error after `.select()`, so the mutant is equivalent and was ignored on purpose.
  - Passing two separate `--mutate` flags instrumented only the second range; comma-separate them.
- **Marker clock**: `provider_called_at` is stamped from the caller's clock (`new Date()`), not the database clock the windows use. That is harmless while only its null-ness counts. If a later change keys anything on its value, prefer database time.
- **Deno**: not installed on this host. No Deno module or test references `PhotoJob`, so the new required fields cannot break `deno check`; CI runs it.
- **Known stale, planned**: `AGENTS.md` § Cloud AI cost protection and `context/foundation/production-config.md:152` state the id-only predicate from `5a70052` until Phase 4. That is planned, not a finding; F1 covers what Phase 4's grep cannot reach.
- **Verdict convention**: a dimension is WARNING only when a WARNING finding sits in it. Dimensions with only observations stay PASS and are annotated.
