# Repoint live references to archived changes Implementation Plan

## Overview

When a change is archived, its folder moves from `context/changes/<id>/` to `context/archive/<date>-<id>/`, and every live reference to the old path then leads nowhere. This plan repoints the 34 such references in live files, adds a guard that lists them (`npm run check:pointers`), and puts that guard in the unit suite so the next archive cannot leave new ones behind.

## Current State Analysis

At planning (master `2a472fd`, 2026-12-28), a `git grep` over tracked files outside `context/archive/` found 233 references to `context/changes/<id>` or `../changes/<id>`:

- **61** point at an active change. They are correct and stay as they are.
- **59** use a made-up id: `x`, `probe-impl-review`, `old` or one of the `gpt26-*` fixtures. They sit in tests, fixtures, the probe `packages/code-reviewer/scripts/phase4-probe.mjs` and a comment in `.github/workflows/review.yml`. Owner rule (change.md Notes): they stay.
- **113** point at one of 31 archived changes:
  - **34** in 21 live files are plain pointers: docs, comments, a skill reference and two active changes' Notes. Every target exists in the archive (checked at planning). They are the Phase 2 checklist.
  - **About 75** are in the tooling of closed studies: `scripts/s19`, `scripts/s20`, `scripts/gpt26`, `scripts/spikes`, `scripts/gen_auto_params_fixtures.py`, `scripts/prod-result-dimensions.py` and `packages/code-reviewer/scripts/`. Many are run-time paths: for example `EVAL` in `scripts/s20/common.py:36`, `CHANGE` in `scripts/s20/trials.py:17`, `change_dir` in `scripts/gpt26/configs/gpt26-wider.json:4`, and `changeDir` in `packages/code-reviewer/scripts/fabrication-grade.mjs:68`. Repointing them would make the tools read and write inside the archive. Some sit in pre-registered configs (`scripts/s20/configs/nlm-grid.json:3`, "Pre-registered by …"). `scripts/gpt26/tests/test_pointers.py` uses the old layout on purpose. Owner decision 2026-12-28: they stay.
  - **5** are comments in applied migrations under `supabase/migrations/`. They stay, so that applied migrations remain byte-identical (assumption, see Key Decisions).
  - **3** are in `test-photos/s17-benchmark-v2.json`. They stay, because the file is pinned by `test-photos/s17-benchmark-v2.sha256`.
  - **1** is the output path of an export command, `packages/code-reviewer/evals/README.md:86`. It stays, because repointing it would tell a reader to write into the archive.
  - **1** is a Bash permission string in the tracked `.claude/settings.local.json:239`. It stays.

Archive folders are always named `YYYY-MM-DD-<id>` (109 folders, checked at planning). Seven old `change.md` files there have no `change_id` field, so the id must come from the folder name, not from `change.md` (origin: `code`, the naming `/rune-archive` uses).

No check exists today. Each archive leaves new dead pointers behind, for example the spec headers fixed in #428 and #429 after `cloud-admin-test-path` and `local-auto-deterministic-sample` were archived. The lesson "Writing a fact into its canonical home leaves every pointer to it stale" (`context/foundation/lessons.md`) asks for the full pointer set as a checklist in the plan. Phase 2 has that checklist.

### Carried from predecessor

none — no Predecessor line

## Definitions

| Term                | Decided meaning                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | Origin                                                                                              | On degenerate data (tie, duplicate, empty, boundary, legacy)                                                                                                                                        | Verified by |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- |
| Pointer             | Text in a tracked file matching `context/changes/<id>` or `../changes/<id>`. `<id>` is the run of `[A-Za-z0-9._-]` after the slash, with trailing dots dropped.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | user                                                                                                | A template (`context/changes/<change-id>/plan.md`, `context/changes/*/plan.md`) has no id and is ignored. Sentence punctuation is not part of the id: `…/retention-reaper).` → `retention-reaper`.  | 1.1         |
| Archived change     | A folder `context/archive/YYYY-MM-DD-<id>/`, where `<id>` is the folder name without the date.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | product                                                                                             | Old `change.md` files without `change_id` are still archived changes. A folder name without the date prefix is not one. An id that is both active and archived counts as active; none exists today. | 1.1         |
| Stale pointer       | A pointer in a live file whose id is an archived change and not an active one.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | user                                                                                                | A made-up id (`x`, `gpt26-gone`) is not stale. A pointer to an active change is not stale.                                                                                                          | 1.1, 2.1    |
| Live file           | A tracked file outside the exemptions. The exemptions are the prefixes `context/archive/`, `scripts/s19/`, `scripts/s20/`, `scripts/gpt26/`, `scripts/spikes/`, `packages/code-reviewer/scripts/` and `supabase/migrations/`; the files `scripts/gen_auto_params_fixtures.py` and `scripts/prod-result-dimensions.py` (study tooling), `scripts/lib/change-pointers.ts` (the exemption constants), `test-photos/s17-benchmark-v2.json` (hash-pinned) and `.claude/settings.local.json` (permission strings); and the single pointer to the `results/` folder of `finder-tool-loop-evals` in `packages/code-reviewer/evals/README.md` (an export command's output path, line 86 at planning). | user (2026-12-28: leave tooling); migrations, pinned files and the export path as a plan assumption | Binary files are skipped. Each exemption carries its reason next to it in the code.                                                                                                                 | 1.1         |
| Dated history entry | A log line that records what happened on a date, such as `github-issues.md`'s "Change folder: …" notes and the `## Status updates` rows. Only its path is repointed. Its words and date stay.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | user (2026-12-28)                                                                                   | A June entry ends up naming an archive path that did not exist in June. Accepted.                                                                                                                   | 2.1         |
| Repoint             | Replace `context/changes/<id>` with `context/archive/<date>-<id>`, keeping the rest of the path and the link's relative form (`../context/archive/…` where it was `../context/changes/…`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | user                                                                                                | The target must exist. All 34 do (checked at planning).                                                                                                                                             | 2.1         |

## Desired End State

`npm run check:pointers` prints nothing and exits 0. The unit suite fails, with a message naming the file, the line and the archive folder to point at, as soon as a live file points at an archived change. The 34 pointers lead to existing files in `context/archive/`. Tooling, applied migrations, hash-pinned files and fixtures are unchanged byte for byte. `AGENTS.md`'s archive extensions tell the archiving agent to repoint pointers in the same PR.

### Key Discoveries:

- `scripts/lib/docs-only.ts` + `tests/docs-only.test.ts` is the pattern to follow: a pure core in `scripts/lib/`, imported by a unit test, with fail-closed behaviour described in its header.
- `npm run check:skills` (`tsx scripts/check-skills-sync.ts`, `package.json:23`) is the pattern for a repo check script.
- `vitest.config.ts:9` includes `tests/**/*.test.ts`. `test:unit` excludes only `jobs.rls.test.ts` (`package.json:17`). The `ci` job runs `test:unit` on every PR, docs-only ones included, so the guard also runs on archive PRs.
- `vitest.config.stryker.ts:12` lists the tests excluded from mutation runs. A test that scans the repository with `git grep` does not belong in a mutant sandbox.
- The two gauntlet-loop trees must stay byte-identical (`scripts/check-skills-sync.ts:26`, `PUBLIC_SKILLS`).
- `deno` is not installed on this host (exit 127 at planning). The Edge Function comment edit is covered by the `ci` job's `deno check` / `deno test`.

## What We're NOT Doing

- No change under `scripts/` or `packages/code-reviewer/scripts/`, not even comments (owner decision 2026-12-28).
- No change to applied migrations, to `test-photos/s17-benchmark-v2.json` or to `.claude/settings.local.json`.
- Nothing inside `context/archive/`. It is immutable.
- No check for pointers to made-up or deleted ids: the guard flags archived ids only.
- No rewording of the text around a pointer, even where that text is out of date (e.g. `.claude/skills/gauntlet-loop/references/bars.md:134-140` still says S-17 "is measuring").
- No decision on whether `.claude/settings.local.json` should be tracked at all. That is a separate question for the owner.
- No change to the managed `/rune-archive` skill. Its durable fallback lives in `AGENTS.md`.

## Implementation Approach

Build the guard first and run it against the real repository: at the end of Phase 1 it must list exactly the 34 pointers of Phase 2's checklist, which proves the guard and the planning inventory agree. Phase 2 then repoints them, wires the repo-wide assertion into the unit suite, and proves it with a staged deliberate break.

## Critical Implementation Details

**Fixtures must not use real archived ids.** The repo-wide test scans `tests/` too. A fixture string such as `context/changes/<a real archived id>` in `tests/change-pointers.test.ts` would make the guard flag its own test. Give the fixture cases their own ids and their own active/archived sets, passed to the pure core. The same holds for this change's own `plan.md` and `plan-brief.md`: they are live files while the change is active, so they never write an old path to an archived change in full. The exemption constants live in `scripts/lib/change-pointers.ts`, which the scan exempts as a single file, so they may.

**`git grep` exits 1 when nothing matches.** Treat exit 1 as "no hits" and any other non-zero exit as a failure, never as a pass.

## Phase 1: The guard finds stale pointers

### Overview

A pure core that, given grep hits and the sets of active and archived ids, returns the stale pointers. Around it sit a repository scan and a CLI that prints the result.

### Changes Required:

#### 1. Pointer core

**File**: `scripts/lib/change-pointers.ts`

**Intent**: Find every pointer in live files whose id names an archived change, and keep the exemptions (with their reasons) in one reviewed list.

**Contract**:

- `readChangeIds(root)` returns `{ active: Set<string>, archived: Map<string, string> }`: active ids are the directories in `context/changes/`; archived ids are mapped to their archive folder name, taken from `context/archive/YYYY-MM-DD-<id>/` folder names.
- `findStalePointers(hits, ids)` takes `hits` (`{ path, line, text }[]`) and returns `{ path, line, id, pointer, archiveFolder }[]`, one per stale pointer, in path and line order. Several pointers on one line each produce a row.
- `scanRepo(root)` reads every tracked text file outside `context/archive/` with `git grep -I -n`, applies `findStalePointers` with `readChangeIds(root)`, and drops the exemptions in the Definitions table. A failed `git` call throws.
- The exemptions are exported constants, each with a one-line reason.

#### 2. CLI

**Files**:

- `scripts/check-change-pointers.ts`: prints `path:line — <pointer> → repoint to context/archive/<folder>/…` per stale pointer, then a line on what to do. That is: repoint it; or, for a path read or written at run time, a hash-pinned file or a fixture, add an exemption with its reason in `scripts/lib/change-pointers.ts`. Exit 0 when none, 1 when any, 2 when the scan fails.
- `package.json`: adds `"check:pointers": "tsx scripts/check-change-pointers.ts"`.

**Intent**: List the stale pointers on demand, the way `check:skills` reports skill drift.

**Contract**: exit codes 0 / 1 / 2 as above; output is one line per stale pointer, sorted by path and line.

#### 3. Unit tests on fixtures

**File**: `tests/change-pointers.test.ts`

**Intent**: Pin the Definitions on degenerate data without touching the repository.

**Contract**: cases for each row of the Definitions table, using fixture ids only. Those are:

- a template id (`<change-id>`, `*`);
- trailing punctuation;
- two pointers on one line;
- an active id;
- a made-up id;
- an id that is both active and archived;
- the `../changes/<id>` form;
- each exemption kind.

### Success Criteria:

#### Automated Verification:

- The pointer tests pass: `npx vitest run tests/change-pointers.test.ts` — not run: needs Phase 1 output
- The check lists exactly the 34 pointers of Phase 2's checklist: `npm run check:pointers` (exits 1; its 34 lines match the checklist's files and lines) — not run: needs Phase 1 output
- The unit suite passes: `npm run test:unit` — at planning: exit 0
- Type checking passes: `npm run typecheck` — at planning: exit 0
- Linting passes: `npm run lint` — at planning: exit 0

**Implementation Note**: Manual checks are acceptance. `/rune-implement` commits a phase once its automated verification passes, then asks the human about these; a pending manual check is reported, not a blocker for the next phase. Phase blocks use plain bullets — the corresponding `- [ ]` checkboxes for these items live in the `## Progress` section at the bottom of the plan.

---

## Phase 2: Repoint the pointers and enforce the guard

### Overview

Repoint the 34 pointers, then make the unit suite fail on any new one.

### Changes Required:

#### 1. The 34 pointers

**Files**:

- `.agents/skills/gauntlet-loop/references/bars.md`, `.claude/skills/gauntlet-loop/references/bars.md`: line 140, the same edit in both trees.
- `astro.config.mjs`: line 38.
- `context/changes/local-engine-ceiling/change.md`: line 57.
- `context/changes/maxim-cloud-path/change.md`: line 12.
- `context/foundation/github-issues.md`: lines 149, 151, 153, 155, 157, 167 and 205.
- `context/foundation/production-config.md`: lines 55, 307 and 507.
- `context/foundation/roadmap.md`: lines 413 and 439.
- `context/foundation/test-plan.md`: line 116.
- `idea-notes.md`: line 47.
- `packages/code-reviewer/evals/README.md`: line 93 only.
- `packages/code-reviewer/src/output-repair.ts`: line 19.
- `packages/code-reviewer/src/prompts.ts`: line 75.
- `src/components/Nav.astro`: line 7.
- `src/lib/engines/chroma-denoise.ts`: line 37.
- `src/lib/enhance-strings.ts`: line 10.
- `src/lib/idle-session.ts`: line 39.
- `src/lib/services/bread.ts`: line 11.
- `supabase/functions/enhance/index.ts`: line 17.
- `test-photos/README.md`: lines 23, 57, 66, 89 and 125.
- `tests/e2e/admin-panel-hidden-from-non-admin.spec.ts`: line 4.

**Intent**: Point each reference at the archived folder it meant. In a dated history entry, change only the path.

**Contract**: line numbers are at master `2a472fd`. Each entry gives the id and the new target. The old path is the same with `context/changes/<id>` in place of `context/archive/<date>-<id>`.

- `.agents/skills/gauntlet-loop/references/bars.md:140` — `cloud-quality-below-local` → `context/archive/2026-08-31-cloud-quality-below-local/defaults-experiment.md`
- `.claude/skills/gauntlet-loop/references/bars.md:140` — `cloud-quality-below-local` → `context/archive/2026-08-31-cloud-quality-below-local/defaults-experiment.md`
- `astro.config.mjs:38` — `sentry-prod-sourcemaps` → `context/archive/2026-06-18-sentry-prod-sourcemaps`
- `context/changes/local-engine-ceiling/change.md:57` — `cloud-quality-below-local` → `context/archive/2026-08-31-cloud-quality-below-local/frame.md`
- `context/changes/maxim-cloud-path/change.md:12` — `maxim-denoise-spike` → `context/archive/2026-12-13-maxim-denoise-spike/evaluations/gate2.md`
- `context/foundation/github-issues.md:149` — `ci-wrangler-action-node24` → `context/archive/2026-06-11-ci-wrangler-action-node24`
- `context/foundation/github-issues.md:151` — `disable-workers-dev-subdomain` → `context/archive/2026-06-06-disable-workers-dev-subdomain`
- `context/foundation/github-issues.md:153` — `jobs-rls-seed-flake` → `context/archive/2026-06-11-jobs-rls-seed-flake`
- `context/foundation/github-issues.md:155` — `bread-chroma-postpass` → `context/archive/2026-06-18-bread-chroma-postpass`
- `context/foundation/github-issues.md:157` — `adaptive-enhancement-parameters` → `context/archive/2026-06-18-adaptive-enhancement-parameters`
- `context/foundation/github-issues.md:167` — `github-packages-skill-distribution` → `context/archive/2026-09-02-github-packages-skill-distribution`
- `context/foundation/github-issues.md:205` — `cloud-quality-below-local` → `context/archive/2026-08-31-cloud-quality-below-local/frame.md`
- `context/foundation/production-config.md:55` — `cloud-model-comparison` → `context/archive/2026-09-28-cloud-model-comparison/change.md`
- `context/foundation/production-config.md:307` — `gpt-image-26-sunburst-delivery` → `context/archive/2026-12-04-gpt-image-26-sunburst-delivery/evaluations/pilot.md`
- `context/foundation/production-config.md:507` — `cloud-flip-on-revalidation` → `context/archive/2026-06-07-cloud-flip-on-revalidation/results.md`
- `context/foundation/roadmap.md:413` — `cloud-quality-below-local` → `context/archive/2026-08-31-cloud-quality-below-local/result-dimensions-census.md`
- `context/foundation/roadmap.md:439` — `account-access-and-password-reset` → `context/archive/2026-05-29-account-access-and-password-reset/phase-3-production-and-nfr.md`
- `context/foundation/test-plan.md:116` — `testing-e2e-north-star` → `context/archive/2026-06-11-testing-e2e-north-star`
- `idea-notes.md:47` — `cloud-quality-below-local` → `context/archive/2026-08-31-cloud-quality-below-local/defaults-experiment.md`
- `packages/code-reviewer/evals/README.md:93` — `finder-tool-loop-evals` → `context/archive/2026-08-10-finder-tool-loop-evals/decision.md`
- `packages/code-reviewer/src/output-repair.ts:19` — `finder-serialization-outage` → `context/archive/2026-09-24-finder-serialization-outage/frame.md`
- `packages/code-reviewer/src/prompts.ts:75` — `finder-severity-structural-retry` → `context/archive/2026-08-19-finder-severity-structural-retry/verification.md`
- `src/components/Nav.astro:7` — `landing-content` → `context/archive/2026-07-05-landing-content/design/brand-lockup-spec.md`
- `src/lib/engines/chroma-denoise.ts:37` — `bread-chroma-postpass` → `context/archive/2026-06-18-bread-chroma-postpass/tuning-results.md`
- `src/lib/enhance-strings.ts:10` — `enhance-ui-refresh` → `context/archive/2026-06-30-enhance-ui-refresh/plan.md`
- `src/lib/idle-session.ts:39` — `session-idle-timeout` → `context/archive/2026-07-08-session-idle-timeout/plan.md`
- `src/lib/services/bread.ts:11` — `cloud-ai-realtime-result` → `context/archive/2026-05-31-cloud-ai-realtime-result/spike-findings.md`
- `supabase/functions/enhance/index.ts:17` — `cloud-ai-realtime-result` → `context/archive/2026-05-31-cloud-ai-realtime-result/plan.md`
- `test-photos/README.md:23` — `cloud-quality-below-local` → `context/archive/2026-08-31-cloud-quality-below-local/result-dimensions-census.md`
- `test-photos/README.md:57` — `cloud-quality-below-local` → `context/archive/2026-08-31-cloud-quality-below-local/photo-candidates.md` (relative link: keep it relative, `../context/archive/…`)
- `test-photos/README.md:66` — `cloud-model-comparison` → `context/archive/2026-09-28-cloud-model-comparison/change.md` (relative link: keep it relative, `../context/archive/…`)
- `test-photos/README.md:89` — `cloud-quality-below-local` → `context/archive/2026-08-31-cloud-quality-below-local/defaults-experiment.md`
- `test-photos/README.md:125` — `cloud-quality-below-local` → `context/archive/2026-08-31-cloud-quality-below-local/defaults-experiment.md`
- `tests/e2e/admin-panel-hidden-from-non-admin.spec.ts:4` — `cloud-ai-paths-admin` → `context/archive/2026-11-26-cloud-ai-paths-admin/plan.md`

#### 2. Repo-wide guard in the unit suite

**Files**:

- `tests/change-pointers.repo.test.ts`: one test asserting `scanRepo(repoRoot)` returns no stale pointers. On failure the message lists them in the CLI's format.
- `vitest.config.stryker.ts`: adds `**/change-pointers.repo.test.ts` to `exclude`, with the reason: it scans the repository with `git`, not a mutated module.

**Intent**: Make the unit suite, and therefore the pre-push hook and the `ci` job, fail on a new stale pointer.

**Contract**: the test reuses `scanRepo`; it adds no exemption of its own.

#### 3. Archive workflow note

**File**: `AGENTS.md`

**Intent**: Tell the archiving agent, in the durable fallback for the managed archive skill, to repoint pointers in the same PR instead of finding out at pre-push.

**Contract**: one bullet under `### Archive workflow extensions (durable fallback)`. It says that after the move, `npm run check:pointers` lists the live pointers to the old folder and the unit suite fails on them. Repoint each to `context/archive/<date>-<id>/`, or add an exemption with its reason in `scripts/lib/change-pointers.ts`.

### Success Criteria:

#### Automated Verification:

- No live pointer to an archived change is left: `npm run check:pointers` — not run: needs Phase 1 output
- The repo-wide guard passes: `npx vitest run tests/change-pointers.repo.test.ts` — not run: needs Phase 2 output
- A staged stale pointer turns the guard red: stage the phase's changes first (`git add` of its touched files, so the restore below returns the repointed version, not the pre-change one), put the line 39 pointer of `src/lib/idle-session.ts` back to its old path, run `npx vitest run tests/change-pointers.repo.test.ts` (red, naming that line), restore from the index with `git checkout -- src/lib/idle-session.ts`, run it again (green) — not run: needs Phase 2 output
- The unit suite passes: `npm run test:unit` — at planning: exit 0
- Type checking passes: `npm run typecheck` — at planning: exit 0
- Linting passes: `npm run lint` — at planning: exit 0
- Formatting passes: `npm run format:check` — at planning: exit 0
- The skill trees stay in parity: `npm run check:skills` — at planning: exit 0
- The code-reviewer package passes: `cd packages/code-reviewer && npm run lint && npm run typecheck && npm test` — at planning: exit 0
- The PR's required checks pass, including `deno check` and `deno test` in the `ci` job: `gh pr checks <n> --watch` — not run: external

#### Manual Verification:

- The owner reads the new `AGENTS.md` bullet — surface: AGENTS.md

**Implementation Note**: Manual checks are acceptance. `/rune-implement` commits a phase once its automated verification passes, then asks the human about these; a pending manual check is reported, not a blocker for the next phase.

---

## Testing Strategy

### Unit Tests:

- `tests/change-pointers.test.ts`: every Definitions row on fixture ids: templates, punctuation, several pointers per line, active, made-up, both active and archived, the relative form, each exemption kind.
- `tests/change-pointers.repo.test.ts`: the real repository has no stale pointer.

### Integration Tests:

- None. The guard reads files only.

### E2E Tests:

- None. No browser-level risk: the only spec touched gets a comment edit.

### Manual Testing Steps:

1. Run `npm run check:pointers` after Phase 1 and compare its 34 lines with Phase 2's checklist.
2. Open three repointed links (one per kind: a foundation doc, a source comment, a relative link in `test-photos/README.md`) and confirm each file exists.

## Performance Considerations

`git grep` over the tracked tree takes well under a second here, so the repo-wide test adds no noticeable time to `test:unit`.

## Migration Notes

None. No data or schema changes.

## References

- Lesson: "Writing a fact into its canonical home leaves every pointer to it stale" (`context/foundation/lessons.md`).
- Pattern: `scripts/lib/docs-only.ts`, `tests/docs-only.test.ts`, `scripts/check-skills-sync.ts`.
- Earlier one-off repoints: PR #428 and #429.

## Progress

> Convention: `- [ ]` pending, `- [x]` done, `- [-]` not applicable (` — n/a: <reason>` required). Append ` — <commit sha>` when a step lands. A Manual row takes ` — accepted at <full sha>` when a human confirms it. Do not rename step titles. See `references/progress-format.md`.

### Phase 1: The guard finds stale pointers

#### Automated

- [x] 1.1 The pointer tests pass — 3941a5f
- [x] 1.2 The check lists exactly the 34 pointers of Phase 2's checklist — 3941a5f
- [x] 1.3 The unit suite passes — 3941a5f
- [x] 1.4 Type checking passes — 3941a5f
- [x] 1.5 Linting passes — 3941a5f

### Phase 2: Repoint the pointers and enforce the guard

#### Automated

- [x] 2.1 No live pointer to an archived change is left — 26b1337
- [x] 2.2 The repo-wide guard passes — 26b1337
- [x] 2.3 A staged stale pointer turns the guard red — 26b1337
- [x] 2.4 The unit suite passes — 26b1337
- [x] 2.5 Type checking passes — 26b1337
- [x] 2.6 Linting passes — 26b1337
- [x] 2.7 Formatting passes — 26b1337
- [x] 2.8 The skill trees stay in parity — 26b1337
- [x] 2.9 The code-reviewer package passes — 26b1337
- [x] 2.10 The PR's required checks pass — 26b1337

#### Manual

- [x] 2.11 The owner reads the new `AGENTS.md` bullet — accepted at 0e3af85c28be7b9a9798561f4f4727f83b28b540
