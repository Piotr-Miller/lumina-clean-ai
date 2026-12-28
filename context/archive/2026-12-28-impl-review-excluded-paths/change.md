---
change_id: impl-review-excluded-paths
title: "Tell the implementation review which changed files the diff excludes"
status: archived
outcome: completed
created: 2026-12-28
updated: 2026-12-29
archived_at: 2026-12-28T23:22:35Z
archive_commit: a3e7670
sync: none
---

## Notes

Tell ai-review's implementation review which changed files the diff excludes, so it stops grading them MISSING. Since #237 (2026-09-21) review.yml cuts all **/*.md from the one pr.diff that both the finder and the implementation review read; the implementation review is never told, so every planned edit to a .md file becomes MISSING → plan_adherence FAIL → REJECTED (seen on PR #431: P1 listed exactly the 24 repoints in .md files, P2 the AGENTS.md bullet). Owner decision 2026-12-28: option B — pass the names of the changed-but-excluded paths (no content) plus a prompt note modelled on the existing diffTruncated note (prompts.ts:264): do not grade them MISSING, say they could not be verified. Owner requirement, verbatim: "B, ale w dalszym ciagu chce, zeby diff tylko z pikami md nie przechodzil wszytskich czeków" — a PR whose diff is only Markdown must still skip (today: empty pr.diff → SKIP_REVIEW, no provider call); the exact scope of "all checks" (AI review only, or also CI's docs-only skip) is to be confirmed in /rune-plan. The prompt is a transcription of the public 10x-impl-review-ci skill pinned by prompts.test.ts, so both skill trees and check:skills are in scope. Push, merge and spend still need the owner.

Planning decisions (2026-12-28, /rune-plan):

- "All checks" means the AI review only. CI's docs-only skip (`scripts/lib/docs-only.ts`) stays unchanged (owner answer).
- A planned change to a listed excluded path is graded neutrally: not MISSING, no finding, no grade lowered. The comment carries a deterministic count line (owner answer).
- Live verification: a paid replay of PR #431 (≤ $0.50) plus this change's own PR run (owner answer).
- Correction to the note above: the skill trees are **not** in scope. `10x-impl-review-ci` computes the full changed-file list (`SKILL.md:99`) and excludes nothing, so the bug exists only in the `packages/code-reviewer` port, the same place the `diffTruncated` note lives. `check:skills` is unaffected.
- 2026-12-28: owner accepted 1.5, 3.3 (PASS: T1 and T2 APPROVED, plan_adherence PASS, no finding on a listed path; control C not run, within the $0.50 limit) and 3.4 (PR #434's comment shows "3 changed paths were left out", no listed path graded MISSING) at bfd5469c633eb25c871f71c0b30bf460c0c319cb.
- 2026-12-28: PR #434 review P1 fixed — `excluded-paths-replay.mjs` now reads `gh variable get OPENROUTER_IMPL_REVIEW_MODEL` itself and records `modelSource`. The recorded run (`replay-431.json`) predates that: the variable was read by hand just before it (`variable OPENROUTER_IMPL_REVIEW_MODEL was not found`, so the package default `anthropic/claude-sonnet-5`, the same model CI ran). P2 (the two pointer exemptions) and P3 (one JSON object per line instead of one `JSON.stringify`) accepted as they are; code-review F1–F3 dismissed (F1 is the planned loud degrade, F2 is covered by the shared glob array, F3 is wrong: `JSON.stringify` escapes quotes and `<` is neutralised).
- 2026-12-29: re-confirmed 1.5 — was accepted at bfd5469c633eb25c871f71c0b30bf460c0c319cb; accepted at cc0fe0b5f66dc9cac632b051e49cd9fdcd4f7584
- 2026-12-29: re-confirmed 3.3 — was accepted at bfd5469c633eb25c871f71c0b30bf460c0c319cb; accepted at cc0fe0b5f66dc9cac632b051e49cd9fdcd4f7584
- 2026-12-29: re-confirmed 3.4 — was accepted at bfd5469c633eb25c871f71c0b30bf460c0c319cb; accepted at cc0fe0b5f66dc9cac632b051e49cd9fdcd4f7584
- 2026-12-29: Progress SHAs repointed to their master commits after the rebase-merge of PR #434 (226e7f6 → 536a3f9, aac52fb → 6315c78, 395a2bd → 580d8d7; same patch-id).
