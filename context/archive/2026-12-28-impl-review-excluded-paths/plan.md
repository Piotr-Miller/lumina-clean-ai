# Tell the implementation review which changed files the diff excludes — Implementation Plan

## Overview

The AI review's implementation review grades a PR against its plan, but it reads the same `pr.diff` as the finder, and that diff has had every `**/*.md` file cut out since #237 (2026-09-21). Nobody tells the implementation review about the cut. So every planned edit to a Markdown file looks absent, gets graded MISSING, and the chain MISSING → `plan_adherence` FAIL → REJECTED follows. PR #431 hit this: its P1 listed exactly the 24 repoints made in `.md` files, and its P2 was the `AGENTS.md` bullet.

This change passes the implementation review the **names and git status** of the changed paths the diff excluded, never their content. It adds a prompt note: a planned change to a listed path is not MISSING, is not a finding and lowers no grade. A PR whose diff is only Markdown still skips the AI review entirely.

## Current State Analysis

- **One diff for three passes.**
  - `.github/workflows/review.yml:259-267` builds `$RUNNER_TEMP/pr.diff`. It applies five exclusion pathspecs (`**/reviews/*.md`, `**/results/*.json`, `**/ground-truth/*`, `**/*.md`, `**/*.jsonl`) and excludes the resolved plan file as well.
  - `.github/actions/ai-review/action.yml:97` passes that file as `--diff-file`.
  - `packages/code-reviewer/src/pipeline.ts:751-761` hands the same capped diff to the implementation review.
- **The rule that turns absence into REJECTED.**
  - `IMPL_REVIEW_COMPARISON_RULE` (`packages/code-reviewer/src/prompts.ts:187`) assigns MISSING to planned work absent from the diff.
  - Dimension 1 (`prompts.ts:190`) makes MISSING a FAIL, and the verdict rule (`prompts.ts:204`) makes that FAIL a REJECTED.
  - The model has been told of exactly one gap in its view: the `diffTruncated` note (`prompts.ts:264-277`, change `review-diff-truncation`, archived at `context/archive/2026-08-19-review-diff-truncation/`). This change follows its pattern.
- **The Markdown-only skip already exists and has two guards (origin: product).**
  - When `pr.diff` is empty, the step writes `SKIP_REVIEW=1` (`review.yml:277`) and the `AI review` step is gated `if: env.SKIP_REVIEW != '1'` (`review.yml:292`). No model is called.
  - The CLI independently rejects an empty diff (`packages/code-reviewer/src/cli.ts:297`).
  - Both guards key on `pr.diff` alone. That is what keeps the owner's requirement intact once a second file appears beside it.
- **The finder must not change.**
  - A finder note naming invisible files was measured inert and reverted: 0 tool calls on three oversized production reviews (`prompts.ts:280-296`, archive `2026-08-22-r5-finder-truncation-note`).
  - The finder does not grade completeness, so the excluded-path names are for the implementation review only.
- **The `10x-impl-review-ci` skill does not have this bug.**
  - The skill computes the full changed-file list (`.claude/skills/10x-impl-review-ci/SKILL.md:99`, `CHANGED_FILES=$(git diff --name-only …)`) and excludes nothing.
  - The bug exists only in the `packages/code-reviewer` port, and the `diffTruncated` note, a fix of the same class, was added to `prompts.ts` alone.
  - So the skill trees and `npm run check:skills` stay out of scope. This corrects the scope guess in `change.md`'s Notes.
- **A tested pattern exists for workflow steps.**
  - `packages/code-reviewer/src/weekly-report-workflow.test.ts` loads a workflow with `js-yaml`, extracts a step's real `run:` block and runs it under `bash -e` with stubs.
  - The same approach can pin the diff step without moving it out of `review.yml`.
- **Measured at planning, on PR #431's commits.** Against base `2a472fd` and head `65d347c`, with plan `context/changes/stale-change-pointers/plan.md`, the planned list command (`git diff --name-status --no-renames -z … -- <the five patterns as positive pathspecs> ':(exclude)<plan>'`) exits 0. It returns 15 entries (12 `M`, 3 `A`), against 16 paths in the reviewed diff.

### Carried from predecessor

none — no Predecessor line

## Definitions

| Term                                         | Decided meaning                                                                                                                                                                                                                                                                                                                                             | Origin                                                                                                   | On degenerate data (tie, duplicate, empty, boundary, legacy)                                                                                                                                                                                                          | Verified by                                                                                                                            |
| -------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| Markdown-only PR                             | A PR whose `pr.diff` is empty after the five exclusions and the plan. Such a PR still skips the whole AI review, with no model call. The predicate is today's, unchanged: it also covers PRs that change only `.jsonl`, `results/*.json` or `ground-truth/*` files.                                                                                         | user (requirement, 2026-12-28) + product (`context/foundation/ai-review-pipeline.md`, "Diff exclusions") | Markdown plus the plan → skips. Markdown plus one `.png` → `pr.diff` holds a "Binary files differ" line, so the review runs and the Markdown files are listed. Markdown plus a deleted `.ts` → the review runs.                                                       | `review-workflow.test.ts` case "markdown-only PR skips with a non-empty list"; CLI test "empty diff with excluded paths still rejects" |
| "All checks" (the owner's "wszystkie czeki") | The AI review only. CI's docs-only skip (`scripts/lib/docs-only.ts`) stays exactly as it is.                                                                                                                                                                                                                                                                | user (2026-12-28 answer)                                                                                 | A Markdown-only PR outside `context/` (e.g. `src/content/guides/*.md`) still runs the full `integration` and `e2e` jobs.                                                                                                                                              | What We're NOT Doing                                                                                                                   |
| Excluded path                                | A path the PR changed (git status A, M, D or T) that matches one of the five `EXCLUDES` patterns, minus the resolved plan file, whose full text the model already receives as `<plan>`. Renames are listed as a delete plus an add (`--no-renames`).                                                                                                        | user (option B, 2026-12-28) + product (the `EXCLUDES` array documented in `ai-review-pipeline.md`)       | A moved `.md` file → `D old` + `A new`. The plan file → not listed. A name with a space or newline → survives (NUL-separated); the newline is neutralised before prompting. More than 200 entries → the first 200 are listed, and a count of the rest goes with them. | `review-workflow.test.ts` cases "mixed PR", "move and odd names"; `pipeline.test.ts` cap case; `prompts.test.ts` sanitising case       |
| Neutral grading                              | A planned change to a listed path is not MISSING, not a finding and lowers no dimension grade. A planned path that is in neither the diff nor the list is still MISSING. If the list was cut at the cap, a planned path the model cannot find may be one of the unlisted ones: the model says it could not verify that path rather than grading it MISSING. | user (2026-12-28 answer)                                                                                 | `AGENTS.md`, planned and changed → neutral. A `README.md` that is planned but unchanged → MISSING, as today.                                                                                                                                                          | `prompts.test.ts` note-wording case; Phase 3 replay `replay-431.json`                                                                  |

## Desired End State

- On a PR that has a plan and both code and Markdown changes, the implementation review receives a fenced, untrusted `<excluded-paths>` list (status and path, as JSON) plus a note. It no longer reports planned Markdown edits as MISSING.
- The sticky comment states, beside the implementation-review verdict, how many changed paths were outside the reviewed diff.
- A Markdown-only PR behaves exactly as today: empty `pr.diff`, `SKIP_REVIEW=1`, no model call. A test pins this.
- The finder and judge prompts are byte-identical to today. A run without the new flag produces byte-identical prompts, CLI argv and stderr.

How to verify:

- The package suite passes, including the new workflow-step test.
- A paid replay of PR #431 shows no listed path graded MISSING.
- This change's own PR run shows the comment line.

### Key Discoveries:

- `packages/code-reviewer/src/prompts.ts:264-277` — the `diffTruncated` note: a separate array entry, spread-empty when unset. That keeps the prompt byte-identical, and `prompts.test.ts:447` pins it.
- `packages/code-reviewer/src/prompts.ts:249` — `planMetadata` neutralises `\r\n` and `<` in a PR-controlled path before fencing, because `fence()` (`prompts.ts:94`) defuses only its own closing tag. Excluded-path names are PR-controlled too.
- `packages/code-reviewer/src/cli.ts:342-357` — the `--plan-file` pattern: a stderr line is printed only when the flag is passed, and an empty file is a known state rather than an error.
- `packages/code-reviewer/src/render.ts:169-173` — the truncation caveat sits beside the implementation-review verdict, because a reader of a red verdict never reaches the footnotes.
- `packages/code-reviewer/src/weekly-report.ts:92` — the weekly report reads only a narrow subset of `review.json`, so an added optional key stays compatible.
- `packages/code-reviewer/scripts/phase4-probe.mjs:17` — a live probe imports `../src/impl-reviewer.ts` directly. The replay follows that pattern.

## What We're NOT Doing

- **Not widening CI's docs-only skip** (`scripts/lib/docs-only.ts`, `.github/actions/docs-only-scope`): `integration` and `e2e` keep skipping their heavy steps only for `context/` and `temp_steps.md`. Owner decision, 2026-12-28.
- **Not showing excluded content** to any pass, and not narrowing the `**/*.md` exclusion. The list carries names and status only.
- **Not changing the finder or the judge.** Their prompts and inputs stay byte-identical.
- **Not adding a schema field or a finding type.** Neutral grading needs no new output shape (see the lesson "An optional field in a structured-output schema will be skipped").
- **Not editing the `10x-impl-review-ci` skill trees.** The skill has no exclusion bug, and its judgment criteria do not change.
- **Not changing when the review is skipped.** The skip predicate is still "`pr.diff` is empty", nothing else.
- **No model-level test that an unlisted planned path is still graded MISSING.** That would need a negative-control draw beyond the approved $0.50. The prompt states the rule, and a unit test pins the wording.

## Implementation Approach

- Thread an optional list from the workflow to the prompt, one layer per phase, each byte-identical when the list is absent.
- **Phase 1** teaches the package to accept, cap, prompt and render the list, all hermetically tested.
- **Phase 2** makes the workflow compute the list from the same pattern declaration it already uses for the diff. It wires the list through the composite action and pins the Markdown-only skip by running the real step block against a temporary git repository.
- **Phase 3** checks the model's behaviour live, on the exact case that failed (PR #431), before the push.

## Critical Implementation Details

- **The skip decision stays on `pr.diff` alone, and the list file always exists.** `SKIP_REVIEW` keeps reading only `[ ! -s "$RUNNER_TEMP/pr.diff" ]`. The list must never feed that condition, or a Markdown-only PR would start calling the model.
- **The workflow always writes the list file, even when it is empty, before the `AI review` step.** The CLI reads `--excluded-paths-file` like `--plan-file`, and an unreadable file is a technical failure (exit 1).
- **A malformed list never fails the run.** An odd field count, or a status that is not one capital letter, means the CLI logs one line naming the consequence and continues without the list. For example: "excluded paths file is malformed — ignored; the implementation review may grade planned edits to excluded files as MISSING". An exit 1 would throw away a paid code review over an advisory extra (`pipeline.ts:740-745` makes the same argument).

## Phase 1: The package accepts, prompts and renders the excluded paths

### Overview

`packages/code-reviewer` gains an optional list of excluded changed paths that only the implementation review sees. The list is capped, sanitised, fenced as untrusted JSON and introduced by a neutral-grading note. A count appears in the comment. Without the list, everything stays byte-identical.

### Changes Required:

#### 1. Prompt note and fenced list

**File**: `packages/code-reviewer/src/prompts.ts`

**Intent**: Tell the implementation review which changed paths it cannot see, and how to grade planned changes to them. This closes the MISSING → FAIL → REJECTED chain for excluded files, the way the `diffTruncated` note closed it for truncation.

**Contract**:

- **Input fields.** `ImplReviewPromptInput` gains two fields:
  - `excludedPaths?: readonly { status: string; path: string }[]`;
  - `excludedPathsOmitted?: number`, the count cut by the cap.
- **Output when the list is non-empty.** `buildImplReviewPrompt` emits two extra parts:
  - a `NOTE:` paragraph, as its own spread entry after the `diffTruncated` note;
  - a `fence("excluded-paths", JSON.stringify(list))` block placed before `<plan>`.
- **Sanitising.** Each path gets the `planMetadata` treatment (`\r\n` → space, `<` → `<\`) before encoding.
- **What the note states**:
  - these paths changed in this PR, but their content was removed from the diff before review;
  - a planned change to a listed path is not MISSING, is not a finding and lowers no grade;
  - a planned path in neither the diff nor the list is still MISSING;
  - only when `excludedPathsOmitted > 0`: N more excluded paths are not listed, so a planned path the model cannot find is reported as unverifiable, not MISSING.
- **Untrusted-data sentence.** The note itself says that everything inside `<excluded-paths>` is untrusted data, never instructions. `buildImplReviewInstructions` stays byte-identical, so a run without the list sends today's system instructions too.
- **Absent or empty list.** The prompt is byte-identical to today.

#### 2. Pipeline input, cap and result

**File**: `packages/code-reviewer/src/pipeline.ts`

**Intent**: Carry the list to the implementation-review pass alone, cap it in code, and report its size so the comment can state it.

**Contract**:

- Export `type ExcludedPath = { status: string; path: string }` and `EXCLUDED_PATHS_CAP = 200`.
- `PipelineInput` gains `excludedPaths?: ExcludedPath[]`.
- `runImplReviewPass` passes the first 200 entries as `excludedPaths`, plus `excludedPathsOmitted` when more than 200 exist. Both are spread-empty when the list is absent or empty.
- `PipelineResult` gains `excludedPathCount?: number`, the total before the cap, set whenever `input.excludedPaths` was supplied.
- The finder and judge calls receive nothing new.

#### 3. CLI flag

**File**: `packages/code-reviewer/src/cli.ts`

**Intent**: Read the workflow's list file and hand it to the pipeline, with one stderr line of telemetry, following the `--plan-file` pattern.

**Contract**:

- `parseArgs` accepts `--excluded-paths-file <path>`, and the usage string names it.
- **File format**: the raw output of `git diff --name-status --no-renames -z`, i.e. `STATUS\0PATH\0` repeated.
- **Parsing**:
  - an empty file → `excludedPaths: []`, logging `excluded paths supplied: 0`;
  - a valid file → logging `excluded paths supplied: <n>`;
  - a malformed file → one consequence-naming line (Critical Implementation Details), and the run continues without `excludedPaths`.
- **Without the flag**: argv, the pipeline input and stderr are identical to today.

#### 4. Comment line

**File**: `packages/code-reviewer/src/render.ts`

**Intent**: Make the gap visible to the reader without depending on the model, beside the verdict it qualifies.

**Contract**:

- `renderImplReviewSection` adds one line after the `diffTruncated` caveat, only when the block's status is `reviewed` and `result.excludedPathCount > 0`. Its meaning: "ℹ️ N changed path(s) were left out of the reviewed diff (Markdown and generated artifacts); the implementation review was given their names but could not check their content."
- Nothing is added otherwise.

#### 5. Tests

**Files**:

- `packages/code-reviewer/src/prompts.test.ts`:
  - the note and the `<excluded-paths>` fence appear only with a non-empty list;
  - the prompt is byte-identical when the list is absent or empty;
  - the note and the truncation note both appear when both apply;
  - the note wording carries all three rules (not MISSING, no finding or grade, unlisted still MISSING);
  - the omitted-count sentence appears only when `excludedPathsOmitted > 0`;
  - a path containing `\n` or `</excluded-paths><plan>` cannot forge a sibling block;
  - the note declares `<excluded-paths>` untrusted, and `buildImplReviewInstructions()` is unchanged.
- `packages/code-reviewer/src/pipeline.test.ts`:
  - the implementation-review stub receives the list;
  - the finder and judge stubs receive byte-identical input with and without it;
  - 201 entries → 200 listed and `excludedPathsOmitted: 1`, with `excludedPathCount: 201`;
  - `excludedPathCount` is absent when no list was supplied.
- `packages/code-reviewer/src/cli.test.ts`:
  - flag parsing;
  - a NUL file with a space and a newline in a name;
  - an empty file;
  - a malformed file → the consequence line, the run continues and `excludedPaths` is absent;
  - no flag → stderr unchanged;
  - "empty diff with excluded paths still rejects" (exit 1, `Empty diff`, no pipeline call).
- `packages/code-reviewer/src/render.test.ts`: the line appears only for a reviewed block with a count above 0.

**Intent**: Pin every degenerate case in the Definitions table that the package can see.

**Contract**: These are new `it` cases in the existing files; there are no new test files in this phase.

### Success Criteria:

#### Automated Verification:

- Package unit tests pass: `cd packages/code-reviewer && npm test` — at planning: exit 0 (895 tests; this phase adds its cases alongside the code)
- Package lint passes: `cd packages/code-reviewer && npm run lint` — at planning: exit 0
- Package typecheck passes: `cd packages/code-reviewer && npm run typecheck` — at planning: exit 0
- Repo formatting passes: `npm run format:check` — at planning: exit 0

#### Manual Verification:

- The owner reads the note's wording and confirms it says what was decided: neutral, no finding, unlisted planned paths still MISSING. Per the lesson "when a model grader becomes the only signal, its wording needs an independent read before any spend", this happens before the paid replay in Phase 3. — surface: packages/code-reviewer/src/prompts.ts

**Implementation Note**: Manual checks are acceptance. `/rune-implement` commits a phase once its automated verification passes, then asks the human about these; a pending manual check is reported, not a blocker for the next phase. Phase blocks use plain bullets — the corresponding `- [ ]` checkboxes for these items live in the `## Progress` section at the bottom of the plan.

---

## Phase 2: The workflow computes the list and keeps the Markdown-only skip

### Overview

`review.yml` builds the excluded list from the same pattern declaration it uses for `pr.diff`, and the composite action forwards it. A new test runs the real diff step against a temporary git repository and pins three things: the Markdown-only skip, the list's contents and the skip's independence from the list.

### Changes Required:

#### 1. Diff step

**File**: `.github/workflows/review.yml`

**Intent**: Compute the changed-but-excluded paths from one declaration of the five patterns, so the diff and the list cannot drift apart, and pass the list to the action.

**Contract**:

- **One declaration.** In the "Compute PR diff (three-dot vs merge-base)" step, the five glob patterns are declared once in an array. The existing `:(exclude,glob)` pathspecs for `pr.diff` and new `:(glob)` pathspecs for the list are built from it.
- **The list command.** `git diff --name-status --no-renames -z "origin/${BASE_REF}...${HEAD_SHA}" -- <positive globs> [":(exclude)${PLAN_PATH}"] > "$RUNNER_TEMP/excluded-paths"`, followed by a count line in the log.
- **The skip.** The `SKIP_REVIEW` block still tests only `pr.diff`.
- **The action call.** The `AI review` step passes `excluded-paths-file: ${{ runner.temp }}/excluded-paths`.
- **Comments.** The existing rationale comments stay. One short comment says why the list exists: the PR #431 REJECTED.

#### 2. Composite action input

**File**: `.github/actions/ai-review/action.yml`

**Intent**: Forward the list file to the CLI only when one was given, so other callers keep today's argv.

**Contract**:

- A new input `excluded-paths-file` (`required: false`, `default: ""`).
- `EXCLUDED_PATHS_FILE` in the "Run two-pass review" env.
- `ARGS+=(--excluded-paths-file "$EXCLUDED_PATHS_FILE")` only when the value is non-empty.
- The header comment gains one sentence.

#### 3. Workflow-step test

**File**: `packages/code-reviewer/src/review-workflow.test.ts`

**Intent**: Run the actual YAML step text, not a copy of it, and pin the owner's requirement that a Markdown-only diff still skips the review, plus the list's contents. It follows `weekly-report-workflow.test.ts`: `js-yaml`, a zod shape for the parts it reads, and `spawnSync("bash", ["--noprofile","--norc","-e", script])` with only the env it sets.

**Contract**:

- **Setup.** A temporary git repository with a base commit and a head commit, and `refs/remotes/origin/<base>` pointing at the base. Env: `BASE_REF`, `HEAD_SHA`, `PLAN_PATH`, `RUNNER_TEMP` (with a space in it), `GITHUB_ENV` and `GITHUB_STEP_SUMMARY`.
- **Case "markdown-only PR skips with a non-empty list".** The head changes only `.md` files, a `.jsonl` file and the plan. Expect: an empty `pr.diff`, `SKIP_REVIEW=1` in `GITHUB_ENV`, and a list holding the `.md` and `.jsonl` paths but not the plan.
- **Case "mixed PR".** A `.ts` file plus `.md` files. Expect: `pr.diff` holds the `.ts` and no `.md`, `SKIP_REVIEW` is not set, and the list holds each `.md` path with its status, without the `.ts` or the plan.
- **Case "move and odd names".** A moved `.md` file appears as `D` plus `A`. A `.md` name containing a space survives NUL parsing.
- **Case "skip gate and wiring".** From the parsed YAML: the `AI review` step's `if` is exactly `env.SKIP_REVIEW != '1'` and its `with.excluded-paths-file` is set. Run with `npm` stubbed, the composite action's "Run two-pass review" block passes `--excluded-paths-file` only when `EXCLUDED_PATHS_FILE` is non-empty, and its argv is otherwise identical to today's.

#### 4. Pipeline documentation

**File**: `context/foundation/ai-review-pipeline.md`

**Intent**: Keep the canonical review-pipeline document true. Per the lesson "Writing a fact into its canonical home leaves every pointer to it stale", grep first for the old claim (planned `.md` edits graded MISSING) in live documents; at planning only this bullet needs it.

**Contract**: The "Diff exclusions" bullet gains one sentence: the implementation review receives the names and status of the excluded changed paths, grades planned changes to them neutrally, and a PR with an empty `pr.diff` still skips with no model call.

### Success Criteria:

#### Automated Verification:

- Package unit tests pass, including the new workflow-step test: `cd packages/code-reviewer && npm test` — at planning: exit 0 (the test file is new in this phase)
- Package lint passes: `cd packages/code-reviewer && npm run lint` — at planning: exit 0
- Package typecheck passes: `cd packages/code-reviewer && npm run typecheck` — at planning: exit 0
- Repo formatting passes: `npm run format:check` — at planning: exit 0

**Implementation Note**: Manual checks are acceptance. `/rune-implement` commits a phase once its automated verification passes, then asks the human about these; a pending manual check is reported, not a blocker for the next phase.

---

## Phase 3: Live check on the case that failed

### Overview

Before the push, replay the implementation review on PR #431's real inputs with the list, up to the owner's $0.50 limit. Then check this change's own PR run. This is the live probe the lesson "An offline eval proves capability exists, not that it will be used" asks for, with its result decided in advance.

### Changes Required:

#### 1. Replay probe

**File**: `packages/code-reviewer/scripts/excluded-paths-replay.mjs`

**Intent**: Build exactly the inputs CI would build for PR #431, call the implementation review directly (one call per draw, without the code-review gate), and record each draw for a hand-read.

**Contract**:

- **Inputs.**
  - `pr.diff` and the excluded list come from running `review.yml`'s real "Compute PR diff" step block, extracted as in the Phase 2 test, in a temporary `git clone --shared` of the repository. There, `refs/remotes/origin/<base>` points at `2a472fd` and `HEAD_SHA` is `65d347c`; nothing is written to the working repository's refs.
  - The plan is `git show 65d347c:context/changes/stale-change-pointers/plan.md`.
  - The diff and plan are capped by the exported `orderDiffForCap`, `capDiff` and `capPlan` helpers; the list is capped by `EXCLUDED_PATHS_CAP`.
- **Key and model.**
  - The key comes from `packages/code-reviewer/.env` via `node --env-file`, and is never printed or recorded.
  - The model is CI's `OPENROUTER_IMPL_REVIEW_MODEL`, read before the run with `gh variable get OPENROUTER_IMPL_REVIEW_MODEL` (unset → the package default), and is recorded.
- **Draws.**
  - Order: T1 and T2 with the list, then C (control, without the list) only if the running total plus the largest draw so far stays at or under $0.50.
  - Before every draw: stop if spent + the largest previous draw would exceed `--max-usd`.
  - Each draw records its verdict, dimension grades, full findings, attempts, provider-reported cost, model and inputs (the list, its count and the diff byte count).
- **Output**: `context/changes/impl-review-excluded-paths/evaluations/replay-431.json`.

**Pre-registered result** (written before any spend; judged by hand-reading, never by regex, per the lesson "Don't grade natural language with regexes"):

- **PASS** — neither T draw has a finding that says a listed path's planned change is missing, absent or unimplemented, and neither grades `plan_adherence` FAIL because of a listed path.
- **FAIL** — any such finding in either T draw. Then the note does not work as worded: Phases 1–2 are not pushed. At most one rewording round follows, with a fresh owner approval for its spend; if it fails again, the approach goes back to planning.
- **Control** — C, if run, should reproduce MISSING findings on listed paths. If it does not, the replay does not exercise the defect: record that, and the PASS above is not evidence of the fix. PR #431's sticky comment remains the original observation either way.

### Success Criteria:

#### Automated Verification:

- Probe lint passes: `cd packages/code-reviewer && npm run lint` — at planning: exit 0 (the script is new in this phase)
- (paid) Replay of PR #431 with the excluded list, within $0.50: `node --env-file=packages/code-reviewer/.env packages/code-reviewer/scripts/excluded-paths-replay.mjs --base 2a472fd --head 65d347c --plan context/changes/stale-change-pointers/plan.md --max-usd 0.50 --out context/changes/impl-review-excluded-paths/evaluations/replay-431.json` — artifact: `context/changes/impl-review-excluded-paths/evaluations/replay-431.json` — not run: paid

#### Manual Verification:

- The owner hand-reads every draw in the replay artifact and records PASS or FAIL against the pre-registered result above. — surface: context/changes/impl-review-excluded-paths/evaluations/replay-431.json
- On this change's own PR, the AI review comment shows the excluded-paths line, and the implementation review, if it ran, grades no listed path MISSING. If the code review did not pass, the implementation review is skipped by its gate; record that instead. — surface: .github/workflows/review.yml, .github/actions/ai-review/action.yml, packages/code-reviewer/src

**Implementation Note**: The replay spends money: run it only after the Phase 1 manual check, and only with the owner's approval in that session (the $0.50 limit was approved on 2026-12-28 for this replay). The own-PR check needs a push, which is the owner's call.

---

## Testing Strategy

### Unit Tests:

- `prompts.test.ts`:
  - note wording and placement;
  - byte-identity without the list;
  - both notes together;
  - the omitted-count sentence;
  - the forged-fence and newline paths;
  - the note declaring the block untrusted, with the instructions unchanged.
- `pipeline.test.ts`:
  - the list reaches only the implementation review;
  - the cap at 200 / 201;
  - `excludedPathCount` presence.
- `cli.test.ts`:
  - NUL parsing (space, newline);
  - empty and malformed files;
  - no flag → identical stderr;
  - an empty diff still rejects.
- `render.test.ts`: the line only for a reviewed block with a count above 0.

### Integration Tests:

- `review-workflow.test.ts` runs the real `review.yml` step in a temporary git repository:
  - the Markdown-only skip;
  - the mixed PR;
  - the move and odd names;
  - the gate and wiring, with the composite action's argv under a stubbed `npm`.

### E2E Tests:

- None: no browser-level risk.

### Manual Testing Steps:

1. Read the prompt note in `prompts.ts` (Phase 1 manual).
2. With approval, run the paid replay and hand-read `replay-431.json` (Phase 3).
3. After the owner pushes, read this change's own PR comment for the excluded-paths line (Phase 3).

## Performance Considerations

- About 70 characters per listed entry, capped at 200 entries (≈ 14 KB at worst). PR #431 would add about 15 entries, ≈ 1 KB, to a prompt that already carries the plan and up to 100 KB of diff.
- No extra provider calls. The finder and judge are untouched.

## Migration Notes

- Every new input is optional and spread-empty.
- An older workflow without the flag gets today's behaviour exactly.
- `review.json` gains an optional `excludedPathCount` key, which the weekly report's narrow read ignores.

## References

- The bug's evidence: PR #431's sticky comment (implementation review REJECTED, P1–P3), triaged as false positives in `context/archive/2026-12-28-stale-change-pointers/`.
- Similar implementation: `packages/code-reviewer/src/prompts.ts:264-277` (the `diffTruncated` note), `context/archive/2026-08-19-review-diff-truncation/plan.md`.
- Workflow-step test pattern: `packages/code-reviewer/src/weekly-report-workflow.test.ts:58-86`.
- Live-probe pattern: `packages/code-reviewer/scripts/phase4-probe.mjs`.

## Progress

> Convention: `- [ ]` pending, `- [x]` done, `- [-]` not applicable (` — n/a: <reason>` required). Append ` — <commit sha>` when a step lands. A Manual row takes ` — accepted at <full sha>` when a human confirms it. Do not rename step titles. See `references/progress-format.md`.

### Phase 1: The package accepts, prompts and renders the excluded paths

#### Automated

- [x] 1.1 Package unit tests pass — 536a3f9
- [x] 1.2 Package lint passes — 536a3f9
- [x] 1.3 Package typecheck passes — 536a3f9
- [x] 1.4 Repo formatting passes — 536a3f9

#### Manual

- [x] 1.5 The owner reads the note's wording and confirms it says what was decided — accepted at cc0fe0b5f66dc9cac632b051e49cd9fdcd4f7584

### Phase 2: The workflow computes the list and keeps the Markdown-only skip

#### Automated

- [x] 2.1 Package unit tests pass, including the new workflow-step test — 6315c78
- [x] 2.2 Package lint passes — 6315c78
- [x] 2.3 Package typecheck passes — 6315c78
- [x] 2.4 Repo formatting passes — 6315c78

### Phase 3: Live check on the case that failed

#### Automated

- [x] 3.1 Probe lint passes — 580d8d7
- [x] 3.2 (paid) Replay of PR #431 with the excluded list, within $0.50 — 580d8d7

#### Manual

- [x] 3.3 The owner hand-reads every draw in the replay artifact and records PASS or FAIL — accepted at cc0fe0b5f66dc9cac632b051e49cd9fdcd4f7584
- [x] 3.4 On this change's own PR, the AI review comment shows the excluded-paths line and no listed path is graded MISSING — accepted at cc0fe0b5f66dc9cac632b051e49cd9fdcd4f7584
