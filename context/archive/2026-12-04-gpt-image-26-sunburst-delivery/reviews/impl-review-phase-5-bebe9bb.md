<!-- IMPL-REVIEW-REPORT -->

# Implementation Review: GPT-Image-2.6 Sunburst Delivery Implementation Plan

- **Plan**: context/changes/gpt-image-26-sunburst-delivery/plan.md
- **Scope**: Phase 5 (phases 1–7)
- **Session**: fresh — the review ran in a fresh subagent context, separate from the implementing session
- **Base**: 4d160cf (Progress: parent of the phase's commit, the Phase 4 review-fix commit)
- **Head**: bebe9bb
- **Worktree**: excluded — the only local change is `context/changes/gpt-image-26-sunburst-delivery/plan.md` (Progress SHA write-back ` — bebe9bb` on rows 5.1–5.3, carried bookkeeping)
- **Checks ran at**: bebe9bb (the current HEAD; the only dirty file is bookkeeping)
- **Manual acceptance**: 0 of 1 confirmed — pending: 5.4
- **Date**: 2026-12-05
- **Verdict**: APPROVED
- **Findings**: 0 critical, 0 warnings, 3 observations

## Verdicts

| Dimension           | Verdict |
| ------------------- | ------- |
| Plan Adherence      | PASS    |
| Scope Discipline    | PASS    |
| Safety & Quality    | PASS    |
| Architecture        | PASS    |
| Pattern Consistency | PASS    |
| Success Criteria    | PASS    |

## Findings

### F1 — The stall spec's `provider_called_at` guard cannot fail in CI

- **Severity**: OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Safety & Quality
- **Location**: tests/e2e/cloud-stall-surfaces-timeout.spec.ts:169
- **Detail**: The guard is meant to prove "the no-op DB trigger, not luck, kept it queued". But the CI serve env sets no `REPLICATE_API_TOKEN`, so if something did call `/start` on the stalled Bread job, `replicateProvider.prepare` rejects before the claim (`supabase/functions/enhance/providers.ts:181-183`), the claim never runs, and `provider_called_at` stays null: the guard passes in exactly the scenario it names. The scenario is still caught today, but by the earlier exact-copy assertion on the timeout alert, because a pre-claim failure writes `start_failed` and shows different text. The guard only bites on a machine whose serve env has a real Replicate token, after the call has already been made (lesson "A guard metric that only exists on success cannot detect failure").
- **Fix**: Also select `status, error_code` and assert `error_code === "timeout"` (the watchdog's write), which fails for any `/start` outcome, pre-claim or not; keep the `provider_called_at` check for the token-present case.
- **Decision**: FIXED — the stall spec now also asserts `error_code` is `"timeout"`, which only `timeout.handler.ts:88` writes, so a stray `/start` turns it red in CI too; the `provider_called_at` check stays for machines with a token. Break: writing `start_failed` there turned it red (`Expected: "timeout" / Received: "start_failed"`), restored, green. Siblings: none — no other spec reads a stalled row. Reopened: none.

### F2 — Cleanup restores a snapshot, so an interrupted run leaves Sunburst active for every later run

- **Severity**: OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Safety & Quality
- **Location**: tests/e2e/sunburst-generative-edit.spec.ts:193
- **Detail**: `originalPaths` is read at test start, after nothing has checked that it is the seeded state, and `afterEach` (`:159-163`) writes that snapshot back. If a local run is killed after `updatePath("sunburst", …, true)` (`:196`) and before `afterEach` (Ctrl-C, a crashed worker), Sunburst stays enabled and active with no caps. The next run then snapshots that state and "restores" it, so it never heals; meanwhile every `chromium`, `cloud-northstar` and `cloud-chroma` spec renders the Sunburst UI, where Process stays disabled until consent, and fails with a locator timeout that does not name the cause. CI is unaffected (ephemeral stack).
- **Fix**: Before activating, assert the starting state is the baseline (`bread` active, `sunburst` not active) and throw a setup error naming the recovery (re-activate Bread in `/admin/cloud` or `npx supabase db reset`).
- **Decision**: FIXED — before activating Sunburst the spec requires the seeded baseline (Bread active, Sunburst inactive) and otherwise throws a setup error naming the recovery (`/admin/cloud`, or `db reset` plus the README unpause). Break: leaving Sunburst active before the run gave that setup error; baseline restored, green. Siblings: north-star and chroma never switch paths. Reopened: none.

### F3 — `tests/e2e/RULES.md` still says only one spec may hold port 8787

- **Severity**: OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Pattern Consistency
- **Location**: tests/e2e/RULES.md:30
- **Detail**: RULES.md says the fixture port is pinned to 8787 and "only ONE spec in the suite may run it … Today that spec is `north-star-cloud-result.spec.ts`; a new spec needing fixture bytes must share its flow, not start a second server", and names Replicate as the only mocked external (`:28`). After this phase three specs bind 8787 (north-star, chroma, and the new OpenAI stub), serialized by chained projects in `playwright.config.ts`, and OpenAI is a second stubbed external. The staleness began with the chroma spec, but this phase adds a new server on that port, and Manual row 5.4 asks the owner to review the spec against this very file. Phase 6's pointer checklist does not list RULES.md.
- **Fix**: Reword the 8787 rule to "only specs serialized through chained projects in `playwright.config.ts` may bind 8787" and add OpenAI (`helpers/openai-stub.ts`) to the mocked-externals line, in Phase 6 or before 5.4.
- **Decision**: FIXED — `tests/e2e/RULES.md` names both 8787 users and both mocked externals (Replicate, OpenAI), and allows binding the port only to specs in the chained projects, listed in order. Siblings: `ci.yml`'s step comments already describe the chain (Phase 5). Reopened: none.

## Review Notes

- **Bookkeeping in diff**: context/changes/gpt-image-26-sunburst-delivery/plan.md
- Plan drift: every Phase 5 item is present and matches intent. That covers the spec (activation via `update_cloud_path`, consent gate, self-POSTed `/start` with the serve-env bearer, result + warning + no-APP1 image assertions, Bread restored), the stub, the fixture and its README recipe, the `cloud-sunburst` project with exactly the planned dependencies plus the `chromium` `testIgnore` entry, the stall-spec guard, and the CI serve env with the `:324` comment updated. No unplanned files.
- Fixture verified with exiftool: Make, Model, GPSLatitude 52°13′37″ N and GPSLongitude 21°0′41″ E are present.
- After both Playwright runs the local `cloud_paths` were back at the seed (`bread` enabled+active; `sunburst` disabled, inactive, 3/30, 0.2100), read through the REST API with the service role.
- Because `cloud-sunburst` depends on the whole `chromium` project, the single-spec run (5.1) executes all 11 tests, the same set as the full gate (5.2). This is as planned and documented in `playwright.config.ts`.
- Not verified here: the staged deliberate break the plan's Implementation Note asks `/rune-e2e` for. The commit carries no record of it, and this review made no file edits to repeat it.
- Deliberate-break evidence from the implementing session (recorded at triage): forwarding the original bytes from `prepareSunburstUpload` turned the spec red on `the image part has no APP1 (EXIF/GPS) segment`; removing the consent condition from Process's `disabled` turned it red on `toBeDisabled` (Received: enabled). Both restored with `git checkout`; green rerun, then the full gate passed (11 of 11).
- Triage verification: `npm run test:e2e` exit 0 (11 passed), `npm run typecheck` exit 0, eslint on both specs exit 0.
- Mutation check skipped: the phase touches only tests, a fixture, Playwright config and CI. No §4 risk module in `src/` changed.
- Lessons: 37 of 41 ledger entries apply to impl-review, selected by their `Applies to` line. F1 applies "A guard metric that only exists on success cannot detect failure"; F3 applies "Writing a fact into its canonical home leaves every pointer to it stale".
- Unattended-run constraints: `change.md` already reads `updated: 2026-12-05` and this is a phase review, so it needs no stamp. This report was not added to `.git/rune/gpt-image-26-sunburst-delivery.carry`, because the session's instructions forbid editing any file but the report. Add it there before the next `/rune-implement` commit.

### Checks run (exit status; output in the session scratchpad)

| Check                                                                                    | Row   | Exit |
| ---------------------------------------------------------------------------------------- | ----- | ---- |
| `npx playwright test --list` (cloud-sunburst project listed; 11 tests in 9 files)        | 5.3   | 0    |
| `npx playwright test tests/e2e/sunburst-generative-edit.spec.ts` (11 passed, 1.3 min)    | 5.1   | 0    |
| `npm run test:e2e` (11 passed, 1.3 min)                                                  | 5.2   | 0    |
| `npm run typecheck`                                                                      | extra | 0    |
| `npm run lint`                                                                           | extra | 0    |
| `npx prettier --check` on the six changed non-binary files                               | extra | 0    |
| `bash .claude/skills/rune-impl-review/scripts/acceptance-state.sh plan.md` (5.4 pending) | —     | 0    |
