<!-- IMPL-REVIEW-REPORT -->

# Implementation Review: Cloud AI Caps in the Database + Owner Admin Panel (Bread only)

- **Plan**: context/changes/cloud-ai-paths-admin/plan.md
- **Scope**: full
- **Session**: fresh
- **Base**: 698eb918c5b087e7e2083a8d02f3891bfe0516e0 (merge-base)
- **Head**: 33c2eca52df1209c766770de2a6069920a3573f0
- **Worktree**: excluded
- **Checks ran at**: 33c2eca52df1209c766770de2a6069920a3573f0 (disposable copy of the committed tree)
- **Manual acceptance**: 9 of 10 confirmed — pending: 5.4
- **Date**: 2026-12-03
- **Verdict**: NEEDS ATTENTION
- **Findings**: 0 critical, 3 warnings, 3 observations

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

### F1 — The rollout preflight relies on a historical pause value

- **Severity**: ⚠️ WARNING
- **Impact**: 🔎 MEDIUM — real tradeoff; pause to reason through it
- **Dimension**: Safety & Quality
- **Location**: context/foundation/production-config.md:210
- **Detail**: The rollout relies on a secret-list result that shows the binding name and on a dated record of the previous setting. Neither establishes the effective value on the live Worker. If the pause has drifted and the old signature is dropped, eligible submissions during the migration-to-deploy window call a missing RPC and return 500.
- **Fix**: Have the release operator reapply `CLOUD_DAILY_CAP=0` to the intended production Worker, verify that deployment is active, and verify the linked Supabase project before applying the migrations.
  - Strength: Establishes the pause on the Worker that still calls the old RPC.
  - Tradeoff: Adds a deliberate secrets deployment before the schema change.
  - Confidence: HIGH — the rollout records that Wrangler lists names and the migration drops the old signature.
  - Blind spot: Production acceptance 5.4 is pending.
- **Decision**: FIXED — the rollout requires reapplying zero, verifying the active Worker version, and confirming the linked production project; siblings: `context/foundation/manual-setup-runbook.md` n/a (initial provisioning and flip-on, not this RPC replacement); reopened: 5.3

### F2 — Routine admission declines generate Sentry warning events

- **Severity**: ⚠️ WARNING
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Safety & Quality
- **Location**: src/lib/services/photo-job.service.ts:153
- **Detail**: With the JavaScript pre-check removed, every exhausted count or budget and each ordinary database pause reaches `captureWarning`. The Worker wires that hook to `Sentry.captureMessage` at `sentry.server.config.ts:11`. The old fast path returned routine daily declines before that hook. Normal authenticated traffic after a limit is reached can now fill the error stream and crowd out actionable failures. The test at `tests/photo-job.service.test.ts:75` requires a warning for every reason.
- **Fix**: Keep expected policy outcomes out of the Sentry warning stream, preserve a warning for an unavailable active path, and assert the distinction in the existing reason-mapping tests.
- **Decision**: FIXED — ordinary declines return quietly and `no_path` still warns through both sinks; siblings: `tests/photo-job.service.test.ts` fixed, `tests/cloud-create-job.handler.test.ts` fixed, storage and retention warning sites n/a (report operational faults); reopened: none

### F3 — The local live-smoke procedure omits the database pause

- **Severity**: ⚠️ WARNING
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Plan Adherence
- **Location**: context/foundation/cloud-live-smoke.md:48
- **Detail**: The active runbook moves from the archived tunnel setup to a UI submission. A reset on the new migrations seeds `cloud_settings.paused = true`, so the submission returns 503 before the runbook can exercise the provider callback. `scripts/f01-smoke.ts:2` also lists startup and exported variables as sufficient, while its admission call requires a policy with room.
- **Fix**: Add the database unpause and sufficient quota for two submissions to the isolated local live-smoke prerequisites, and point the F-01 smoke header at the local policy setup.
- **Decision**: FIXED — documented the local unpause, two-job headroom, and current Vault wiring; siblings: `scripts/f01-smoke.ts` fixed, `scripts/spikes/d1-live-submit.ts` fixed, `tests/README.md` n/a (already documents the stubbed fixture); reopened: none

### F4 — Active documentation overstates billing and points to a removed check

- **Severity**: 🔎 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Plan Adherence
- **Location**: context/foundation/test-plan.md:78
- **Detail**: The Risk 3 guidance still sends reviewers to two checks and the removed count helper. `README.md:7` says the caps bound the Replicate bill, while usage only counts retained rows under the planned accounting predicate and uses estimated costs. `context/foundation/production-config.md:125` also places the older deployment date beside the new model without naming which migration that date describes.
- **Fix**: Point Risk 3 at the sole RPC, describe the cap in terms of counted jobs and estimated USD, and make the August deployment date explicitly refer to the earlier boolean RPC.
- **Decision**: FIXED — updated the current cost and test guidance; siblings: `README.md` fixed, `FEATURES.md` fixed, `context/foundation/production-config.md` fixed, `context/foundation/roadmap.md` fixed, dated S-16 records n/a (describe the older gate); reopened: none (5.3 already reopened by F1)

### F5 — PUT tests leave the malformed JSON fallback unprotected

- **Severity**: 🔎 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Safety & Quality
- **Location**: src/lib/services/cloud-admin.handler.ts:198
- **Detail**: The cap-policy PUTs are part of the Risk 3 path because they set the values used at admission. Stryker removed the shared `request.json()` catch body and the unit suite still passed. In that case a malformed body can escape as an unhandled parsing error instead of returning the API's 400 `invalid_body` envelope. Existing schema-validation cases submit valid JSON.
- **Fix**: Exercise malformed JSON through both admin PUT handlers and assert the 400 envelope with no policy I/O.
- **Decision**: FIXED — both PUTs now assert the JSON-specific 400 envelope and zero policy I/O; siblings: `tests/cloud-create-job.handler.test.ts` fixed for the create-job parser; reopened: none

### F6 — The timestamp test can pass without an admission waiting on the lock

- **Severity**: 🔎 OBSERVATION
- **Impact**: 🔎 MEDIUM — real tradeoff; pause to reason through it
- **Dimension**: Success Criteria
- **Location**: tests/jobs.rls.test.ts:985
- **Detail**: The test observes that a separate transaction holds the advisory lock, then starts the admission request. The holder releases after a fixed sleep. If the admission reaches Postgres after release, the comparison also accepts a transaction-start timestamp. The test can pass without having exercised the timing property it names.
- **Fix**: Release the lock after observing the admission waiting, and keep the current timestamp assertions.
  - Strength: Makes the database contention an asserted precondition.
  - Tradeoff: Requires a controlled transaction and teardown for the holder.
  - Confidence: HIGH — the existing poll observes the holder before the request starts.
  - Blind spot: The implementation uses the planned post-lock clock. The gap concerns test evidence.
- **Decision**: FIXED — the fixture observes the blocked admission in PostgreSQL before releasing the tagged holder; siblings: day and month boundary tests n/a (seed explicit row timestamps), count and money fan-outs n/a (assert committed admission outcomes); reopened: 1.5

## Review Notes

- **Bookkeeping in diff**: `context/changes/cloud-ai-paths-admin/`, `context/foundation/roadmap.md`.
- **Excluded local work**: `context/foundation/lessons.md` holds the shared amendment recorded in the Phase 5 commit message. Review verification used the committed tree. 36 of 40 committed lessons applied to this stage.
- **Scope**: All five phases have ancestral Progress SHAs. The test-environment guard and cap parser come from the earlier phase reviews. The revision migration is covered by the Phase 3 addendum. The provider seam and GPT path remain separate follow-ups.
- **Acceptance**: The shared script reported `current` for 1.5, 1.6, 2.6, 3.6–3.9, 4.2 and 5.3. The 1.5 record documents 10 of 10 detected failures for each lock-less count and money oracle alongside 10 of 10 passing runs with the lock restored. 5.4 is the pending production rollout.
- **Database review**: Checked RLS and table and RPC privileges separately. Read Committed admission relies on the lock and the volatile function's fresh snapshots. [Supabase Data API permissions](https://supabase.com/docs/guides/api/securing-your-api) · [PostgreSQL function volatility](https://www.postgresql.org/docs/17/xfunc-volatility.html)
- **Verification environment**: Isolated loopback Supabase project with separate ports and a stubbed Edge Function. Optional logging and Studio services were excluded after their health checks prevented the first start. The clean copy needed `astro sync` before typecheck and lint could resolve Astro's generated types.
- **Mutation testing**: Scoped Stryker runs for test-plan Risk 3 covered `cloud-create-job.handler.ts`, admission in `photo-job.service.ts:40–157` and policy writes in `cloud-admin.handler.ts:179–320`. Exit 0 for both runs. The combined result was 145 killed, 45 survived, 8 uncovered and 0 errors. F5 records the actionable parser gap. Remaining outcomes included equivalent guards, error copy and logging changes, older branches outside this change, and query-filter regressions already exercised by the real Postgres integration suite. SQL concurrency is covered by the integration oracles.

## Automated verification

| Progress      | Check                                                                     | Result                                                                                 |
| ------------- | ------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| 1.1           | `npx supabase db reset --local`                                           | Exit 0. Both Cloud AI migrations applied and the CLI reported a finished local reset.  |
| 1.2           | `npm test`                                                                | Exit 0. 645 tests passed in 36 files.                                                  |
| 1.2           | `npm run test:e2e -- --workers=3`                                         | Exit 0. 10 passed against the verified local policy fixture and stubbed Edge Function. |
| 1.3, 2.2, 3.2 | `npm run typecheck`                                                       | Exit 0 after Astro type generation.                                                    |
| 1.4, 5.2      | `npm run format:check`                                                    | Exit 0. All matched files use Prettier code style.                                     |
| 2.1, 3.1      | `npm run test:unit`                                                       | Exit 0. 579 tests passed in 35 files.                                                  |
| 2.3, 3.3      | `npm run lint`                                                            | Exit 0 after Astro type generation. 0 errors, 102 warnings.                            |
| 2.4, 3.4      | `npm test -- tests/jobs.rls.test.ts`                                      | Exit 0. All 66 tests passed.                                                           |
| 2.5           | Removed helper search across `src`, `scripts` and `tests`                 | Exit 0 for the negated check. Zero matches.                                            |
| 3.5           | `npm run build` and built-content check                                   | Exit 0. The emitted server chunk contains the Cloud AI admin heading.                  |
| 4.1           | `npx playwright test tests/e2e/admin-panel-hidden-from-non-admin.spec.ts` | Exit 0. 3 passed, including auth setup and both direct 404 cases.                      |
| 5.1           | Env-only wording search in `AGENTS.md` and `idea-notes.md`                | Exit 0 for the negated check. Zero matches.                                            |
| Additional    | `npm run check:skills`, `git diff --check`                                | Exit 0. Nine public skill file pairs matched and Git found no whitespace errors.       |

## Triage verification

- **F3** — Ran the documented SQL against a disposable Supabase stack and read back `paused: false`, daily cap 3, monthly cap 90 and the usage payload. The release rollout and live provider acceptance remain owner checks.
- **F5 correction** — The existing settings test already sent malformed JSON and asserted the status and code. Stryker's empty catch body passed `undefined` into schema validation, which produced a generic 400. The new exact-envelope assertions distinguish that regression. Scoped mutation testing killed all 17 mutations in the two parse branches and admission warning branch.
- **F6** — The focused integration test passed with the shipped clock and failed at `after_release: false` when the disposable RPC used transaction-start time. Restored the shipped RPC before the full suite.
- **Final gates** — `npm test` passed all 648 tests in 36 files on the disposable stack. The preceding run hit a timeout in the existing admin-policy cleanup hook. The final run passed that hook. Typecheck, lint (0 errors, 102 warnings), and formatting passed.
- **Acceptance after triage** — Reopened 1.5 and 5.3 because their checked files changed. 5.4 remains pending. The other seven acceptance rows are current.
