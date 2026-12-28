# Tell the implementation review which changed files the diff excludes — Plan Brief

> Full plan: `context/changes/impl-review-excluded-paths/plan.md`

## What & Why

The AI review's implementation review grades a PR against its plan, using the same diff as the finder. Since #237 that diff has had every Markdown file cut out, and nobody tells the implementation review about the cut. So every planned `.md` edit is graded MISSING, then `plan_adherence` FAIL, then REJECTED. That is what happened on PR #431 (P1: 24 repoints in `.md` files; P2: the `AGENTS.md` bullet).

This change gives the implementation review the names and git status of the cut paths, never their content, plus a note: planned changes to listed paths are graded neutrally.

## Starting Point

- `review.yml` builds one `pr.diff` with five exclusion patterns plus the plan.
- When `pr.diff` is empty, the review skips with no model call (`SKIP_REVIEW`), and the CLI rejects empty diffs too.
- The only "you can't see everything" note the implementation review gets today is the one about truncation (`prompts.ts:264`).
- The `10x-impl-review-ci` skill computes the full file list and does not have this bug.

## Desired End State

- On a PR with code, Markdown and a plan, the implementation review sees a fenced `<excluded-paths>` list and stops reporting planned Markdown edits as MISSING.
- The sticky comment says how many changed paths were outside the reviewed diff.
- A Markdown-only PR still skips the AI review entirely.
- The finder and judge are untouched.

## Key Decisions Made

| Decision                         | Choice                                                                                              | Why (1 sentence)                                                                                    | Source            |
| -------------------------------- | --------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- | ----------------- |
| Fix shape                        | Option B: pass the excluded paths' names and status plus a prompt note                              | Tells "changed but unseen" apart from "not changed", which a blanket rule cannot                    | User (2026-12-28) |
| Scope of "all checks"            | AI review only; CI's docs-only skip unchanged                                                       | Markdown outside `context/` includes rendered guides and agent rules, which should keep their tests | User (2026-12-28) |
| Grading of a listed planned path | Neutral: not MISSING, no finding, no grade lowered; the comment carries a deterministic count line  | Avoids a repeated finding on every PR with `.md`, while the reader still learns about the gap       | User (2026-12-28) |
| Unlisted planned path            | Still MISSING                                                                                       | The list exists to separate "unseen" from "absent", so an unchanged planned file must still fail    | Plan              |
| Live verification                | Paid replay of PR #431 (≤ $0.50, 2 draws + optional control) plus this change's own PR run          | Tests exactly the bug that occurred before the push; a lesson asks for a live probe                 | User (2026-12-28) |
| Finder and judge                 | Byte-identical                                                                                      | A finder note naming invisible files was measured inert and reverted (r5-finder-truncation-note)    | Plan              |
| Skill trees                      | Not edited                                                                                          | The skill computes the full file list, so the bug lives only in the CI port                         | Plan              |
| List source                      | The same pattern array as `pr.diff`; `--name-status --no-renames -z`; plan omitted; cap 200 + count | One declaration cannot drift; NUL-separated names survive any filename                              | Plan              |
| Malformed list                   | Log the consequence and continue without it                                                         | An exit 1 would throw away a paid code review over an advisory extra                                | Plan              |
| Workflow test                    | Run the real YAML step in a temp git repo (`weekly-report-workflow.test.ts` pattern)                | Pins the Markdown-only skip on the actual step text, not a copy                                     | Plan              |

## Scope

**In scope:**

- `packages/code-reviewer`: `prompts.ts`, `pipeline.ts`, `cli.ts`, `render.ts` and their tests; a new `review-workflow.test.ts`; a replay probe script.
- `.github/workflows/review.yml` (the diff step and the action input) and `.github/actions/ai-review/action.yml`.
- One sentence in `context/foundation/ai-review-pipeline.md`.

**Out of scope:**

- CI's docs-only skip.
- Showing excluded content, or narrowing the `**/*.md` exclusion.
- Finder and judge changes.
- Schema changes.
- The `10x-impl-review-ci` skill trees.
- A model-level negative control for unlisted planned paths (beyond budget).

## Architecture / Approach

The workflow's diff step runs a second `git diff` over the same patterns as positive pathspecs and writes `STATUS\0PATH\0` pairs to a file. The skip decision still reads only `pr.diff`. The composite action forwards the file with `--excluded-paths-file` only when it is set. The CLI parses it into `{status, path}[]` and the pipeline caps it at 200. The implementation review alone receives a sanitised JSON `<excluded-paths>` fence plus a neutral-grading note, and the comment renders the total count. Every layer is spread-empty without the list, so old invocations are byte-identical.

## Phases at a Glance

| Phase                                | What it delivers                                                                               | Key risk                                                                             |
| ------------------------------------ | ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| 1. Package accepts, prompts, renders | Optional list → note + fence + count line, hermetically tested                                 | Note wording read as "anything unseen is fine" — the owner reads it before any spend |
| 2. Workflow computes the list        | Same-pattern list in `review.yml`, action input, real-step test pinning the Markdown-only skip | The list accidentally feeding the skip — pinned by the "markdown-only PR skips" case |
| 3. Live check                        | Paid replay of #431 (≤ $0.50) + this PR's own run                                              | Two draws are a small sample; the control may not reproduce the bug                  |

**Prerequisites:** the local OpenRouter key in `packages/code-reviewer/.env` (present); owner approval at the moment of spend; the owner's push for the own-PR check.
**Estimated effort:** ~2 sessions across 3 phases.

## Open Risks & Assumptions

- Two treatment draws can miss a low-rate failure. The own PR adds a third draw only if its code review passes.
- No model-level test proves an unlisted planned path is still graded MISSING. The prompt states it and a unit test pins the wording only.
- If the replay fails, there is at most one rewording round (lesson: set a round budget) before the approach returns to planning.

## Success Criteria (Summary)

- PR #431's inputs, replayed with the list, produce no MISSING finding on a listed path.
- A PR changing only Markdown still shows "skipping the AI review" and costs nothing.
- The package suite, lint, typecheck and repo formatting stay green, with new cases for every degenerate input.
