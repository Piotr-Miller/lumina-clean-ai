<!-- IMPL-REVIEW-REPORT -->

# Implementation Review: Cloud AI Provider Seam Implementation Plan

- **Plan**: context/changes/cloud-ai-provider-seam/plan.md
- **Scope**: Phase 4 (phases 1–5)
- **Session**: fresh
- **Base**: 475515a2e9f59a03ad19e51926ce20c5acd017ce (Progress, last Phase 3 implementation commit)
- **Head**: ad5fab3819c6dc80d361067c3d955f33b4c998b0
- **Worktree**: included(context/changes/cloud-ai-provider-seam/plan.md)
- **Checks ran at**: ad5fab3819c6dc80d361067c3d955f33b4c998b0
- **Manual acceptance**: 1 of 1 confirmed
- **Date**: 2026-12-04
- **Verdict**: NEEDS ATTENTION
- **Findings**: 0 critical, 2 warnings, 1 observation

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

### F1 — The bilingual MVP report still describes the old counting rule

- **Severity**: ⚠️ WARNING
- **Impact**: 🏃 LOW — quick decision. Fix is obvious and narrowly scoped. Safe to batch.
- **Dimension**: Plan Adherence
- **Location**: context/mvp-check-report.md:31 and :93
- **Detail**: The English and Polish cost-cap paragraphs still describe a global UTC-day tally of billable jobs and exclude failures before reaching the model. The report already carries a December correction to its fast-path description, but the counting claim follows that correction in the present tense. The current rule reserves quota at admission and retains it after a claim even if the provider call fails. The planned wide sweep searched for `pre-model` under `context/foundation/` and omitted this top-level `context/` report. The Markdown inventory missed it because it uses different wording.
- **Fix**: Keep the historical report and put a dated link to the current cost-protection rule after each language's cost-cap paragraph. Label the original counting text as historical.
- **Decision**: FIXED (owner, 2026-12-04) — `context/mvp-check-report.md` keeps both cost-cap paragraphs and adds a dated note after each (EN and PL) labelling the counting text historical, stating the three-clause rule with `jobs.created_at` windows, and linking `AGENTS.md` § Cloud AI cost protection.

### F2 — The production checklist still asks the owner to apply the predecessor migrations

- **Severity**: ⚠️ WARNING
- **Impact**: 🏃 LOW — quick decision. Fix is obvious and narrowly scoped. Safe to batch.
- **Dimension**: Safety & Quality
- **Location**: context/foundation/production-config.md:300
- **Detail**: The pending list gives two live-looking instructions for `db push --linked`. The new entry targets the provider seam. The older entry still asks the owner to apply both cloud-policy migrations and configure admin access, although §7 records the two migrations applied on December 3 and the archived plan records acceptance of the full rollout in 5.4. Following the older entry now could run the pending provider-seam migration before performing its own preflight.
- **Fix**: Mark the predecessor entry complete and link it to the dated rollout record so that the open entry points directly to the provider-seam preflight.
- **Decision**: FIXED (owner, 2026-12-04) — the `cloud-ai-paths-admin` Pending entry is struck through and marked DONE 2026-12-03, linked to §7 and the archived plan's 5.4, with a warning not to re-run its `db push`; the open entry is the provider-seam migration.

### F3 — Two summaries omit which timestamp assigns a job to a quota window

- **Severity**: 🔎 OBSERVATION
- **Impact**: 🏃 LOW — quick decision. Fix is obvious and narrowly scoped. Safe to batch.
- **Dimension**: Plan Adherence
- **Location**: context/foundation/production-config.md:250 and context/foundation/roadmap.md:417
- **Detail**: The runbook and roadmap give the three-clause predicate, but neither ties the UTC day and month to `jobs.created_at` as Phase 4 requires (plan line 319). Both summaries introduce `provider_called_at` next to quota accounting, so a reader can reasonably use the claim timestamp in a manual comparison. The migration filters on `created_at` (lines 138–152 and 225–228). A job admitted before UTC midnight and claimed after midnight still counts in its admission window.
- **Fix**: State in the rollout runbook that quota windows use `jobs.created_at` in UTC, then link the roadmap summary to that rule.
- **Decision**: FIXED (owner, 2026-12-04) — the §7 provider-seam runbook states that a job counts in the UTC day and month of `jobs.created_at`, never `provider_called_at`, with the midnight example; `roadmap.md:417` names `jobs.created_at` and links that section.

## Review Notes

- **Bookkeeping in diff**: context/changes/cloud-ai-provider-seam/change.md, context/changes/cloud-ai-provider-seam/plan.md, context/foundation/roadmap.md.
- **4.1** — The planned `grep -rln "replicate_prediction_id"` Markdown inventory with the plan's exclusions exited 0. Output listed `AGENTS.md`, `context/foundation/cloud-live-smoke.md`, `context/foundation/production-config.md` and `context/foundation/roadmap.md`. The smoke guide uses the ID to inspect a webhook, and the production runbook labels the old index predicate as an August read-back. The Phase 4 commit body accounted for the eight hits in the planned wider sweep at the base. Searching tracked Markdown for the old wording outside that path filter exposed F1.
- **4.2** — `npm run format:check` exited 0. Output was `All matched files use Prettier code style!`.
- **4.3** — The acceptance script exited 0 and returned `current` for `AGENTS.md` at the recorded head.
- The new rule matches all three SQL sites in `20261204120000_provider_seam_marker.sql`. The `enhance-strings.ts` edit changes a comment under the approved wider sweep. The shared UI string and executable behavior are identical at base and head.
- The working-tree plan changes contain the automated commit suffixes and the owner's acceptance entry. The review includes both. There were no other pre-existing working-tree changes.
- Reviewed 37 of 41 ledger entries tagged for implementation review. The pointer-enumeration lesson informed the search for old wording and stale rollout status.
- Mutation check skipped. Risk #3 covers the cap and quota accounting behavior, and Phase 4 changes documentation and one comment. The migration and application behavior behind that risk are outside this phase's diff.
