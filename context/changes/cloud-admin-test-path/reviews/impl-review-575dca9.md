<!-- IMPL-REVIEW-REPORT -->

# Implementation Review: Admins can test a Cloud AI path the public does not use

- **Plan**: context/changes/cloud-admin-test-path/plan.md
- **Scope**: full
- **Session**: fresh
- **Base**: 58080cdd11c98878fe1e8be204b13cb957b2d931 (explicit; equals `git merge-base origin/master HEAD`. The local `master` ref is stale at 7732737, an ancestor of 58080cd)
- **Head**: 575dca9e2152db3dd2585425c13c13c15b58d370
- **Worktree**: excluded (context/changes/cloud-admin-test-path/plan.md: the Progress SHA write-back for 5.1–5.2, bookkeeping)
- **Checks ran at**: 575dca9e2152db3dd2585425c13c13c15b58d370 (current HEAD)
- **Manual acceptance**: 0 of 5 confirmed — pending: 1.5, 2.5, 3.5, 4.3, 5.4
- **Date**: 2026-12-24
- **Verdict**: NEEDS ATTENTION
- **Findings**: 0 critical, 1 warning, 4 observations

## Verdicts

| Dimension           | Verdict |
| ------------------- | ------- |
| Plan Adherence      | WARNING |
| Scope Discipline    | WARNING |
| Safety & Quality    | WARNING |
| Architecture        | PASS    |
| Pattern Consistency | PASS    |
| Success Criteria    | PASS    |

## Findings

### F1 — The chroma gate follows the public path, not the path the maintainer is shown

- **Severity**: ⚠️ WARNING
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Safety & Quality
- **Location**: src/pages/index.astro:70
- **Detail**: `chromaEnabled = (… CHROMA_POSTPASS_ENABLED) && cloudPath.publicPath?.id === "bread"`, while the island gets `activeCloudPath={cloudPath.shown}`. The flag is used in one place only: `useCloudJob` passes it to `maybePostprocessCloudResult` (src/components/hooks/useCloudJob.ts:362), which does not check the provider or the format (src/lib/services/cloud-result-postprocess.client.ts:101-120). So the post-pass follows the public path, while the result it acts on comes from the shown path. Two failure scenarios:
  1. The public path is Bread, `CHROMA_POSTPASS_ENABLED` is on, and the test path is `maxim`. The maintainer's MAXIM result gets Bread's chroma post-pass before the browser gamma step. That breaks the owner decision of 2026-12-04, which the comment just above the line still states (`:65-66`: "on any other path it is off … whatever the flag"). The test then shows a result the public would never get on MAXIM.
  2. The public path is Sunburst (today's production) and the test path is `bread`. The maintainer's Bread result has no post-pass, although the public would get one on Bread.

  Either way, the change misses its stated goal ("the enhance page as if the test path were active"). The split comes from the plan: the Definitions row "What a maintainer sees" kept "the chroma gate" with the landing copy, on the public path. So this is a flaw in the plan, which the code follows faithfully. Landing copy describes the product to everyone and belongs on the public path. The chroma flag describes the island's own result and belongs on the shown path. No test pins either choice.

- **Fix**: Gate on the shown path: `… && cloudPath.shown?.id === "bread"`. Keep `landingCopyFor(cloudPath.publicPath)`, and amend the plan's Definitions row. For everyone who is not a maintainer, `shown === publicPath` (`readCloudPathForPage`, `cloud-path.service.ts:81-84`), so the public sees no change.
- **Decision**: FIXED in 321de8a — the chroma gate is `chromaPostpassApplies(flag, cloudPath)` on the shown path, unit-tested for both reviewer scenarios (staged break: red on the old gate). Was: ACCEPTED — Lead decision 2026-12-24 (the owner asked the Lead to run this change; the owner may overturn): fix. Gate the chroma post-pass on the shown path through a pure `chromaPostpassApplies(flag, cloudPath)` in `cloud-path.service.ts`, keep landing copy on the public path, amend plan.md's Definitions row and Phase 2 bullet, and unit-test both reviewer scenarios. Applied in the impl-review fix commit.

### F2 — The rollout doc says the DB pause and the env kill-switch still stop test jobs; for a real maintainer submission they do not

- **Severity**: 💡 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Plan Adherence
- **Location**: context/foundation/production-config.md:380-382
- **Detail**: §7 "Admin test path — rollout" says that with the flag set, "the DB pause, the env kill-switch, the lock and every cap and budget … still apply". That is true of `p_allow_test_path` on its own, which is what the migration and AGENTS.md state, and they are precise. It is not true of an actual submission. For a maintainer, `cloud-create-job.handler.ts` always sends `p_bypass_pause: true` (`:204`). With env `0` it skips the early 503 and sends `INT4_MAX` instead (`:167-170`). So neither pause stops a test job. Failure scenario: the owner leaves `admin_test_path_id = 'maxim'` set and hits a Replicate incident. They follow §7's emergency stop (`CLOUD_DAILY_CAP=0` or the DB pause), read this section, and believe MAXIM test submissions are stopped too. Any open maintainer tab can still submit MAXIM jobs. Only clearing the test path stops them, and the section names that only as "Rollback". The impact is bounded, because `ADMIN_USER_IDS` is the owner alone, but this section is the one operators read.
- **Fix**: In that sentence, say that the flag on its own skips neither pause, but that a maintainer's submission also carries the pause bypass and so passes both pauses. Then add: "to stop test jobs, clear the test path".
- **Decision**: FIXED in 321de8a — production-config.md and AGENTS.md now say neither emergency stop halts a maintainer's test jobs and that clearing the test path does. Was: ACCEPTED — Lead decision 2026-12-24 (the owner asked the Lead to run this change; the owner may overturn): fix. Reword production-config.md's Admin test path section and the AGENTS.md passage: inside the function the flag skips nothing, but a maintainer's real submission also carries the maintainer bypass, so neither the DB pause nor env `0` stops test jobs; clear the test path (or remove the uuid from `ADMIN_USER_IDS`) to stop them. Applied in the impl-review fix commit.

### F3 — In-code pointers still say the database admits only the enabled active path

- **Severity**: 💡 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Plan Adherence
- **Location**: src/lib/services/cloud-create-job.handler.ts:191-192; src/types.ts:68-70; src/types.ts:116; src/lib/services/photo-job.service.ts:101; src/pages/api/enhance/cloud/create-job.ts:35-36
- **Detail**: Phase 5's intent is that no document keeps describing the old contract (lessons: "Writing a fact into its canonical home leaves every pointer to it stale"). Its grep contract only searched for the pause-bypass wording, so these comments were missed:
  - the admission comment says `admit_cloud_job` checks "that the requested path is the enabled active one";
  - `CreatePhotoJobCommand.pathId` says "The database admits only when it is still the enabled active path";
  - `AdmissionRejection` says `no_path` means "the requested path is not it";
  - `photo-job.service.ts` lists "the active path" among the checks;
  - the route says a maintainer "passes both pauses", with no mention of the test path.

  Each of these is now false for a maintainer naming the admin test path. A later editor who trusts them could "simplify" the code against a contract that no longer exists, which is the AGENTS.md cap paragraph's drift history repeating in code comments.

- **Fix**: In each of the five places, add the exception: "… or, for a maintainer (`p_allow_test_path`), the admin test path".
- **Decision**: FIXED in 321de8a — the five comments name the admin test path exception. Was: ACCEPTED — Lead decision 2026-12-24 (the owner asked the Lead to run this change; the owner may overturn): fix. Add the admin-test-path exception to the five comments. Applied in the impl-review fix commit.

### F4 — The maintainer's test-path read is never run against a real database before production

- **Severity**: 💡 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Safety & Quality
- **Location**: src/lib/services/cloud-path.service.ts:97-119
- **Detail**: `readAdminTestPath` runs two queries: the `cloud_settings.admin_test_path_id` read and the `cloud_paths` row read. They are covered only by a stubbed client in `tests/cloud-path.service.test.ts`. The E2E spec drives the non-maintainer side, which never calls the function. `jobs.rls.test.ts` tests the SQL and the settings handler, not the page read. A scoped Stryker run (`--mutate src/lib/services/cloud-path.service.ts:77-141`) leaves `.select("admin_test_path_id")→.select("")` (`:99`), `.from("cloud_paths")→.from("")` (`:114`) and `.select("id, provider")→.select("")` (`:115`) alive.

  Failure scenario: a renamed column or a wrong table name in this read passes CI. Its failure is logged, and the maintainer silently gets the public path with no notice. It first surfaces after `db push`, merge and deploy, during the hosted smoke. The smoke procedure checks for the notice before submitting, so no money is spent on the wrong path, but a production rollout step is lost. Two other survivors need no assertion: `.retry(true)` at `:101`/`:118` is cosmetic, and the optional chain at `:110` gives the same `null` outcome.

  This maps to test-plan Risk #2 (an unauthorized request reaching Cloud AI processing) through the plan's Phase 4 risk statement. The security side of that risk is covered by the E2E spec and its staged break 1. Only the maintainer's positive path is uncovered.

- **Fix**: Add one case to `tests/jobs.rls.test.ts` in the admin test path block. With `admin_test_path_id = 'maxim'`, `readCloudPathForPage(supabaseAdmin, { isAdmin: true })` must equal `{ shown: { id: "maxim", provider: "replicate-maxim" }, publicPath: { id: "bread", provider: "replicate" }, isAdminTest: true }`, and `{ isAdmin: false }` must return Bread with `isAdminTest: false`.
- **Decision**: FIXED in 321de8a — `tests/jobs.rls.test.ts` case (l) runs the real page lookup on the local stack (staged wrong-column break: red). Was: ACCEPTED — Lead decision 2026-12-24 (the owner asked the Lead to run this change; the owner may overturn): fix. Add case (l) to the admin test path block of `tests/jobs.rls.test.ts`, calling the real `readCloudPathForPage` on the local stack for a maintainer and a non-maintainer, proven by a staged wrong-column break. Applied in the impl-review fix commit.

### F5 — Unplanned additions, each benign and explained in its commit body

- **Severity**: 💡 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Scope Discipline
- **Location**: src/components/admin/CloudAdminPanel.tsx:371-376; context/foundation/production-config.md:354-367; context/foundation/test-plan.md:146; tests/e2e/admin-test-path-hidden-from-public.spec.ts:247-252; scripts/f01-smoke.ts:132; scripts/spikes/d1-live-submit.ts:85; tests/e2e/RULES.md:85-88
- **Detail**: None of these is in the plan's "Changes Required":
  - an amber "Admins are on the test path … Clear it when the test is done" banner, plus `pathStateLabel`, in the panel;
  - the MAXIM rollout in production-config corrected from "Not applied yet" to "Applied 2026-12-23 (db push at 20:16:20Z)". This checks out against `context/changes/maxim-cloud-path/evaluations/rollout.md:19`;
  - the test-plan spec count changed from "eight" to "ten";
  - an admitted control request added to the E2E spec, recorded in 2eb7ab4 as "accepted by the Lead";
  - `allowTestPath: false` in two operator scripts, which the new required `CreatePhotoJobCommand` field forces;
  - the RULES.md list of `assertDispatchInert` callers, which RULES.md itself requires.

  None widens a security or cost boundary: the banner only reads `settings`, and the control job is deleted in teardown. The plan, read as ground truth by later reviews and `/rune-archive`, does not mention them.

- **Fix**: Add a short "Addenda" note to plan.md listing the panel banner, the MAXIM status correction and the E2E control request. The forced script edits need no record.
- **Decision**: FIXED in 321de8a — plan.md has a dated Addenda section. Was: ACCEPTED — Lead decision 2026-12-24 (the owner asked the Lead to run this change; the owner may overturn): fix. Add a dated Addenda section to plan.md listing the unplanned additions. Applied in the impl-review fix commit.

## Review Notes

- **Bookkeeping in diff**: context/changes/cloud-admin-test-path/change.md, context/changes/cloud-admin-test-path/plan.md, context/changes/cloud-admin-test-path/plan-brief.md, context/changes/cloud-admin-test-path/evaluations/phase4-breaks.md
- **Lessons**: 37 of 41 ledger entries apply to impl-review by their `Applies to` line. The ones that bear on this diff were used as priors: the one-guarded-write admission gate (superseding entry), blanket grants, stale pointers, the self-explaining-comment rule, silent degradation, and SHA-bound evidence. The migration complies with all of them.
- **Security of the admission path, verified**:
  - The only route to a disabled path is `p_allow_test_path is true` plus a non-null `admin_test_path_id` plus `p_path_id` equal to it (migration `:156-162`). The check runs after the advisory lock and after the pause check.
  - The new function body differs from 20261205120000 only in the signature and this branch (body diff checked).
  - Exactly one overload exists, and only `service_role` may execute it. Test (h) passes, and the revoke/grant trio covers the 9-argument signature.
  - `est_cost_usd` is `NOT NULL` on `cloud_paths`, so a disabled test path cannot skip the budget checks with a null estimate.
  - The flag comes only from `isOnAllowlist(user.id, …)`, and `user` is verified by `getUser()` in middleware. A body `allowTestPath` key is stripped, which a unit test pins.
  - The page computes `isAdmin` the same way. A non-maintainer never reads `cloud_settings`, and a forged `pathId` gets the same `no_path`/503 as any wrong path, so there is no oracle on whether a test path is set.
  - 8-key and 7-key calls resolve and are never unlocked (test (k)), so migration-before-deploy is safe as claimed.
- **Automated checks (all at 575dca9; output captured to files, exit codes read directly)**:
  - `npm run typecheck`: exit 0.
  - `npm run lint`: exit 0 (0 errors, 104 existing no-console warnings).
  - `npm run test:unit`: exit 0 (45 files, 894 tests).
  - The focused set from rows 2.1 and 3.1 (`npx vitest run tests/cloud-create-job.handler.test.ts tests/photo-job.service.test.ts tests/cloud-path.service.test.ts tests/cloud-admin.handler.test.ts`): exit 0 (139 tests).
  - `npx prettier --check` on every touched non-bookkeeping file: exit 0.
  - `deno check` and `deno test` over `supabase/functions/enhance/`: exit 0 (128 passed). There is no Edge change, as planned.
  - `npx vitest run tests/jobs.rls.test.ts` against the already-running local stack, where 20261223120000 was confirmed applied by `supabase migration list --local`: exit 0 (106 tests). The first attempt failed at module load because the three env vars were not exported. After exporting them from `supabase status`, it passed. No `db reset` was run.
  - Row 5.2's `git grep -n "p_bypass_pause" -- ':!context/archive' ':!supabase/migrations'`: exit 0. The doc hits are justified in 575dca9's body.
- **Not run**:
  - Row 1.1's fresh-stack apply. The owner decision of 2026-12-24 replaced it with `migration up --local`. Its result is the applied migration listed locally, and CI `integration` applies every migration to a fresh stack.
  - Rows 4.1 and 4.2 (E2E), because the caller excluded the E2E suite. The evidence is 2eb7ab4's body ("each passed 13 tests on the local stack") and `evaluations/phase4-breaks.md`: two staged breaks, each red, then restored and green again.
- **Row 5.3 (paid)**: not run (paid). Its artifact `context/changes/cloud-admin-test-path/evaluations/rollout.md` is absent. That is expected, not a finding: the row is still `[ ]`, change status is `implementing`, and the rollout waits for the owner's approval of `db push`, the merge and the ~$0.02 spend.
- **Mutation check**: it fired, because the change touches the behaviour behind test-plan Risk #2 (gate bypass: a non-maintainer reaching a disabled path) and Risk #3 (cap integrity: test jobs counting). There is no research.md, so the mapping comes from plan.md Phase 4's risk statement and its Definitions table.
  - Stryker scoped to `src/lib/services/cloud-create-job.handler.ts:133-215`, 52 mutants. Repeated `--mutate` flags kept only the last, so the two files ran separately.
    - No qualifying survivor. The survivors in range sit in the existing sweep block (`:180`, not touched by this change).
    - `allowTestPath: isAdmin` (`:205`) has no Stryker mutator, since it is a bare identifier. Unit tests and staged break 2 cover it.
  - Stryker scoped to `src/lib/services/cloud-path.service.ts:77-141`, 51 mutants: the survivors are reported in F4.
  - The SQL in the migration cannot be mutated by Stryker. Integration tests (a)–(k) cover it instead.
- **Session**: fresh. This reviewer did not implement the change.
- **change.md stamp**: `updated` was already 2026-12-24, and `status: implementing` stays, because row 5.3 is unfinished, so this is not a full review of a finished change. The file is byte-unchanged.

## Re-review 2 (2026-12-24)

- **Scope**: full — the report's scope
- **Session**: fresh
- **Base**: 575dca9e2152db3dd2585425c13c13c15b58d370 (previous round)
- **Head**: 321de8a
- **Worktree**: excluded (context/changes/cloud-admin-test-path/reviews/impl-review-575dca9.md: this report's own Decision write-back, bookkeeping)
- **Checks ran at**: 321de8a (current HEAD)
- **Manual acceptance**: 0 of 5 confirmed — pending: 1.5, 2.5, 3.5, 4.3, 5.4
- **Verdict**: APPROVED
- **Findings**: 0 critical, 0 warnings, 1 observation
- **Closes**: F1, F2, F3, F4, F5

### F6 — The comment above the page's path read still says the chroma gate follows the public path

- **Severity**: 💡 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Plan Adherence
- **Location**: src/pages/index.astro:48-49
- **Detail**: This is a sibling of F1 that its fix missed. F1's behaviour fix holds (see Notes). But the comment block above the path read still ends: "Landing copy and the chroma gate keep following the public path, for everyone." Twenty lines below, in the same file, the code and its new comment (`:67-68`) say the chroma gate follows the shown path. Failure scenario: the next editor of this file reads the top comment as the contract. They see `chromaPostpassApplies(…, cloudPath)` as a deviation from it and revert it to `publicPath`, which brings back the F1 defect. This is the stale-pointer lesson inside a single file. F1's Decision line lists no siblings, so the "Siblings before FIXED" search either did not reach this comment or was not recorded. The rest of the chroma pointers were checked with `git grep -i 'chroma gate'` outside the archive, and all agree with the fix: `cloud-path.service.ts:55`, the plan's Definitions row and Phase 2 bullet, the Addenda, plan-brief and change.md. The one older mention is `context/changes/maxim-cloud-path/research.md:181`, a snapshot of `index.astro` from before this change.
- **Fix**: Replace the last sentence at `index.astro:48-49` with "Landing copy keeps following the public path, for everyone; the chroma gate follows the shown path (chromaPostpassApplies)."
- **Decision**: FIXED in 6114723 — the comment says the island's mode and the chroma gate follow the shown path. Was: ACCEPTED — Lead decision 2026-12-24 (the owner asked the Lead to run this change; the owner may overturn): fix. Reword the comment at `src/pages/index.astro:46-49` so the island's mode and the chroma gate follow the shown path and only landing copy follows the public one. Siblings: `git grep -n -i 'chroma gate' -- src` lists only `cloud-path.service.ts:55` (already agrees) and this comment. Applied in the F6 fix commit.

### Notes

- **F1 — closed.**
  - `chromaPostpassApplies(flagOn, cloudPath)` (`cloud-path.service.ts:100-102`) returns `flagOn && cloudPath.shown?.id === "bread"`. `index.astro:69-74` passes it the same flag expression as before; `a && b && c ? true : d` still groups as `(a && b && c) ? true : d`.
  - Non-maintainers are unchanged. For them `readCloudPathForPage` returns the same object as `shown` and `publicPath` (`:81-84`, and `:86-88` when an admin's test path is absent or equal to the public one). With the Supabase env missing, both are `null`, so `shown?.id === publicPath?.id` in every non-test case.
  - Both env flags are `envField.boolean(… default: false)` (`astro.config.mjs:168,175`), so the argument is a real boolean. `npx astro check`, which type-checks the `.astro` file that `tsc --noEmit` skips, reports 0 errors.
  - The new unit test covers both scenarios from round 1 plus the flag-off and unavailable cases. An independent staged break, the helper reverted to `publicPath` in a temporary worktree at 321de8a, failed: `expected true to be false` on public Bread with the MAXIM test path. Restored, then the worktree was removed.
- **F2 — closed.**
  - production-config.md's new ⚠️ block (`:387-392`) matches `cloud-create-job.handler.ts`:
    - `bypassPause: isAdmin` (`:204`);
    - env `0` skips the early 503 for a maintainer (`:167`) and becomes `NO_ENV_CEILING` (`:170`);
    - a positive env value is passed through as the ceiling ("A positive env value still caps them").
  - The inside-the-function sentence (`:381-383`) is accurate. AGENTS.md:20 carries the same statement and the way out (clear the test path, or remove the uuid from `ADMIN_USER_IDS`).
- **F3 — closed.** All five comments now name the exception, and each one matches the migration's branch:
  - `cloud-create-job.handler.ts:191-193`;
  - `types.ts:68-71`;
  - `types.ts:117-118`;
  - `photo-job.service.ts:101-102`;
  - `api/enhance/cloud/create-job.ts:35-37`.
- **F4 — closed.**
  - Case (l) (`tests/jobs.rls.test.ts:2000-2025`) calls the real `readCloudPathForPage` with `supabaseAdmin` on the local stack. A maintainer gets MAXIM with `isAdminTest`, a non-maintainer gets Bread, and nothing is logged. The case clears the setting in `finally`.
  - Run alone: green. With the same staged break the fix commit names (`.select("admin_test_path_id")` → `.select("admin_test_path")`, in a temporary worktree): red, with `expected { shown: { id: 'bread' … } } to deeply equal { shown: { id: 'maxim' … } }`.
  - Afterwards the local `admin_test_path_id` reads `null`.
- **F5 — closed.**
  - The `## Addenda` section sits after `## References` and before `## Progress`, so Progress stays the single section at the bottom, after References, as the progress-format contract requires.
  - `acceptance-state.sh` still parses the plan: exit 0, every Manual row `pending`.
  - The addendum lists the panel banner, the MAXIM status correction, the spec count, the E2E control request, the forced script and RULES.md edits, and the F1 helper.
- **Nothing else broken.** 321de8a also amends plan.md's Definitions row and Phase 2 bullet, plan-brief.md, and change.md Notes. All are bookkeeping. They also commit the 5.1–5.2 Progress SHAs that round 1 excluded as an uncommitted write-back.
  - No Manual row was accepted, so none needed reopening, and none is `stale`.
  - The admission SQL, the handler's flag decision, the E2E spec and the panel are untouched by this commit.
- **Automated checks at 321de8a (exit codes read directly)**:
  - `npm run typecheck`: 0.
  - `npx astro check`: 0 (0 errors, 0 warnings).
  - `npm run lint`: 0 (0 errors, 104 existing warnings).
  - `npm run test:unit`: 0 (896 tests, up from 894: the two new `chromaPostpassApplies` cases).
  - Focused `cloud-path.service`, `cloud-create-job.handler` and `photo-job.service` tests: 0 (73 tests).
  - `npx prettier --check` on every file 321de8a touched outside the report: 0.
  - `npx vitest run tests/jobs.rls.test.ts` on the local stack: 0 (107 tests, up from 106: case (l)).
  - The E2E suite and the paid row 5.3 were not run, as in round 1.
- **Local stack state.** `tests/jobs.rls.test.ts` restores the migration seed in `afterAll`, which includes `paused = true`. After the integration runs, the local stack is paused, so re-apply the unpause from `tests/README.md` before the next E2E run.
