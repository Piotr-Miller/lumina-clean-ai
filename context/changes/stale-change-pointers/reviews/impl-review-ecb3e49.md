<!-- IMPL-REVIEW-REPORT -->

# Implementation Review: Repoint live references to archived changes

- **Plan**: context/changes/stale-change-pointers/plan.md
- **Scope**: full
- **Session**: fresh
- **Base**: 2a472fdd3bf48fce79a16c8e008ee6413ac97136 (merge-base)
- **Head**: ecb3e490179c51d028bd9f88e397a21459d543fa
- **Worktree**: excluded (clean)
- **Checks ran at**: ecb3e490179c51d028bd9f88e397a21459d543fa (HEAD); Phase 1's count re-run in a temporary checkout of 3941a5f
- **Manual acceptance**: 0 of 1 confirmed — pending: 2.11
- **Date**: 2026-12-28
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

### F1 — The `scripts/` exemption covers more than its reason

- **Severity**: 💡 OBSERVATION
- **Impact**: 🔎 MEDIUM — real tradeoff; pause to reason through it
- **Dimension**: Safety & Quality
- **Location**: scripts/lib/change-pointers.ts:77-82
- **Detail**: The exemption is the whole `scripts/` prefix. Its reason says "tooling of closed studies reads and writes these paths at run time", and the plan's inventory says the same. At HEAD, the 65 exempted hits under `scripts/` sit in `s19/`, `s20/`, `gpt26/`, `spikes/`, `gen_auto_params_fixtures.py` and `prod-result-dimensions.py`, plus the exemption constant in `scripts/lib/change-pointers.ts` itself. But the prefix also silences scripts that are still maintained: `scripts/lib/*.ts` (`docs-only.ts`, `public-skills-parity.ts`, …), `check-skills-sync.ts`, `resolve-bread-version.ts` and `generate-recovery-link.ts`. A comment written there next month that points at a change folder will never be flagged when that change is archived. The guard exists to catch exactly that. This follows the plan's Definitions row "Live file", so it is a plan-level gap, not drift. The owner decision of 2026-12-28 forbids editing `scripts/`, but it does not require the scan to skip it.
- **Fix**: Replace the `scripts/` prefix with the study paths that hold those 65 hits (`scripts/s19/`, `scripts/s20/`, `scripts/gpt26/`, `scripts/spikes/`, and the two `.py` files as `file` exemptions). Exempt `scripts/lib/change-pointers.ts` as a `file` with the reason "holds the exemption constants". Update the `ships the exemptions the plan decided` test and the plan's Definitions row to match.
  - Strength: the guard then covers maintained scripts, and no file under `scripts/` changes, so the owner decision still holds. `npm run check:pointers` is green before and after (checked: every hit under `scripts/` sits in one of those paths).
  - Tradeoff: a new study folder under `scripts/` needs its own exemption line the first time it is archived. The guard then fails with a message that names the way out.
  - Confidence: HIGH — the per-path grouping of the 82 hits the exemptions remove was measured at HEAD.
  - Blind spot: `scripts/s17/` and `scripts/benchmarks/` hold no archived pointer today, so narrowing does not change their status. Whether they count as "tooling of closed studies" is the owner's call.
- **Decision**: FIXED — Fix now; `scripts/` prefix replaced by `scripts/s19/`, `scripts/s20/`, `scripts/gpt26/`, `scripts/spikes/` (prefix), the two `.py` files and `scripts/lib/change-pointers.ts` (file); fixture test moved its tool file to `scripts/s20/tool.py`; new test pins that `scripts/lib/docs-only.ts` is still scanned; plan Definitions row "Live file" and the Critical Implementation Details note updated. Checks after the fix, each exit 0: pointer tests (26), `check:pointers` (249 read, none stale), `test:unit` (983), `typecheck`, `lint`, `format:check`, `check:skills`; siblings: `packages/code-reviewer/scripts/` n/a (all ten files are study probe or grading scripts, so its reason holds); reopened: none

## Review Notes

- **Bookkeeping in diff**: context/changes/stale-change-pointers/change.md, context/changes/stale-change-pointers/plan.md, context/changes/stale-change-pointers/plan-brief.md, context/foundation/github-issues.md, context/foundation/roadmap.md (the last two also carry planned repoints: lines 149–205 and 413/439, path-only, checked by word diff)
- All 34 repoints are path-only edits. Every new `context/archive/…` target exists, and the two relative links in `test-photos/README.md` stayed relative (`../context/archive/…`).
- Plan drift: every file in the diff is either named in the plan or bookkeeping. No EXTRA, no MISSING.
- Automated checks at HEAD, each exit 0: `npx vitest run tests/change-pointers.test.ts` (24 tests), `npm run check:pointers` ("no live pointer… (247 pointers… read)"), `npx vitest run tests/change-pointers.repo.test.ts`, `npm run test:unit` (49 files, 982 tests), `npm run typecheck`, `npm run lint`, `npm run format:check`, `npm run check:skills`, and in `packages/code-reviewer` `npm run lint`, `npm run typecheck` and `npm test`.
- 1.2 re-checked in a temporary checkout of 3941a5f: `check:pointers` exited 1 and printed exactly 34 `→ repoint` lines.
- 2.3 re-run in a temporary checkout of HEAD, not in the user's tree. With the old path put back on `src/lib/idle-session.ts:39`, the repo test was red and named `src/lib/idle-session.ts:39`. After `git checkout`, it was green. Both checkouts were removed afterwards.
- 2.10: `gh pr checks 431` at head ecb3e49 shows `ci`, `integration`, `e2e`, `code-reviewer` and `ai-review` passing. `deno` is not installed here, so `deno check` and `deno test` count only through the `ci` job.
- The guard can miss a stale pointer locally while CI catches it. Active ids come from directories on disk (`readChangeIds`, as the plan's Definitions say), so an old `context/changes/<id>/` folder left behind by an archive move (for example one still holding untracked files) counts as active. Locally, the guard then reports "no live pointer", while CI's fresh checkout fails. No such folder exists today: every directory in `context/changes/` holds tracked files, and none has an archived twin. Noted, not a finding.
- Lessons: 34 of 41 ledger entries apply to impl-review. The ones that shaped this review are "Writing a fact into its canonical home leaves every pointer to it stale" and "A check that cannot say what it found is a safety defect": the report names state, subject and way out, the scan refuses to pass when it read 0 pointers, and git exit 1 is told apart from a failure.
- Practice rules: `ai-dev-practices/agents-md.md` was read for the `AGENTS.md` bullet. The bullet comes with an enforcing check (the unit suite), which follows that file's rule "turn a rule that must hold into … a CI check".
- Mutation check skipped: no file the change touches implements a risk from `context/foundation/test-plan.md` §2. The source edits are comment-only, and `scripts/lib/change-pointers.ts` is repository tooling.
