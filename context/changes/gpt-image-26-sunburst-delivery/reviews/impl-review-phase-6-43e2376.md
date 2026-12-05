<!-- IMPL-REVIEW-REPORT -->

# Implementation Review: GPT-Image-2.6 Sunburst Delivery Implementation Plan

- **Plan**: context/changes/gpt-image-26-sunburst-delivery/plan.md
- **Scope**: Phase 6 (phases 1–7)
- **Session**: fresh
- **Base**: 88dd336b876be8c62af8b1589eb21c00a312cb12 (Progress: parent of the phase's commit, after the Phase 5 review fixes and acceptance record)
- **Head**: 43e237682fb8007a6c0d1f490d5ee47125f5540d
- **Worktree**: excluded — the only local change is `context/changes/gpt-image-26-sunburst-delivery/plan.md` (Progress SHA write-back ` — 43e2376` on rows 6.1–6.2, carried bookkeeping)
- **Checks ran at**: 43e237682fb8007a6c0d1f490d5ee47125f5540d (the current HEAD; the only dirty file is bookkeeping)
- **Manual acceptance**: 0 of 1 confirmed — pending: 6.3
- **Date**: 2026-12-05
- **Verdict**: APPROVED
- **Findings**: 0 critical, 1 warning, 1 observation

## Verdicts

| Dimension           | Verdict |
| ------------------- | ------- |
| Plan Adherence      | WARNING |
| Scope Discipline    | PASS    |
| Safety & Quality    | PASS    |
| Architecture        | PASS    |
| Pattern Consistency | PASS    |
| Success Criteria    | PASS    |

## Findings

### F1 — Three live pointers still state the pre-Sunburst facts

- **Severity**: ⚠️ WARNING
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Plan Adherence
- **Location**: AGENTS.md:63; tests/README.md:144; context/foundation/production-config.md:397
- **Detail**: Phase 6's intent is "The repo states what is true after this change, and nothing else." All nine checklist items are done, but grepping the old claims (lesson _Writing a fact into its canonical home…_: grep the negation) finds three pointers outside the checklist that still state the old fact:
  1. `AGENTS.md:63` (Product) describes Cloud AI only as "Bread on Replicate via async pipeline: … Replicate prediction → webhook callback → Supabase Realtime push". The section agents read first does not mention the second path (`sunburst`, provider `openai`, synchronous inside `waitUntil`). Line 20 of the same file now names both paths.
  2. `tests/README.md:144` tells the reader setting up the stubbed E2E stack to "Keep `CLOUD_PIPELINE_ENABLED=false` (no provider call)". That holds only for the Worker's `.dev.vars`, and the Worker does not read the flag (no `src/` reference). The Edge serve env now needs `true` for the Sunburst spec (`test-plan.md` §6.3, `ci.yml:402`). A reader who follows the README rather than §6.3 turns the pipeline off, and the Sunburst spec's `/start` gets a 200 "skipped".
  3. `production-config.md:397` (the `cloud-ai-paths-admin` pending entry) still says "the open entry above is the provider-seam migration, with its own preflight". The seam migration was applied on 2026-12-04. The open entry is now the Sunburst one, two entries up.
- **Fix**: Edit the three lines. Add the Sunburst sync path to `AGENTS.md:63`, or point it to the "Cloud AI cost protection" paragraph. Scope `tests/README.md:144` to `.dev.vars` and refer to §6.3 for the Edge serve env. Make `production-config.md:397` name the Sunburst entry, or drop "the open entry above".
- **Decision**: FIXED — owner 2026-12-05: the three lines now name the Sunburst path (AGENTS.md Product), scope `CLOUD_PIPELINE_ENABLED=false` to `.dev.vars` and point to §6.3 for the Edge serve env (tests/README.md), and name the Sunburst entry as the open one (production-config.md).

### F2 — test-plan §4 keeps two stale counts beside the corrected spec count

- **Severity**: 🔍 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Plan Adherence
- **Location**: context/foundation/test-plan.md:132, context/foundation/test-plan.md:136
- **Detail**: The phase corrected the e2e row's spec count from five to eight, which is right: there are 8 `tests/e2e/*.spec.ts` files. The two rows next to it still carry counts that this change made more wrong:
  - `:132` says "31 test files in `tests/`". There are 39 outside `tests/e2e/`: 36 at merge-base `005abf1`, plus `canvas-redraw-bound`, `cloud-path.service` and `landing-copy` from this change.
  - `:136` says "Three `*.test.ts` files" sit next to the Deno modules. There are six: five before, plus `openai-images.test.ts` from this change.

  Both counts were already stale before this change.

- **Fix**: Replace each count with the glob it comes from, so it cannot go stale. Or write 39 and six.
- **Decision**: FIXED — owner 2026-12-05: both counts replaced by the globs they come from (`tests/*.test.ts`, `supabase/functions/enhance/*.test.ts`).

## Review Notes

- **Bookkeeping in diff**: context/changes/gpt-image-26-sunburst-delivery/plan.md, context/foundation/roadmap.md (also checklist item 9; its content matches the plan)
- **Plan drift: all nine checklist items MATCH.**
  - `AGENTS.md`: the provider/path claim, the `E2E_OPENAI_BASE_URL` warning, the cost-protection paragraph (`p_path_id`, `p_bypass_pause`, maintainer bypass) and the CI `e2e` paragraph.
  - `cloud-live-smoke.md`: the seam warning and the sync-path section with checks (a)–(e), which match Phase 7's hosted checks.
  - `production-config.md`: the `OPENAI_API_KEY` secret bullet, the credential-inventory row, the §7 rollout entry, §8 OpenAI cost controls, the bypass and the pending entry.
  - `test-plan.md`: the R1 sync-path note, the §5 flip-ON row, the spec count and the §6.3 serve env.
  - `idea-notes.md`, the three guides and `roadmap.md:412,418`.
- **Doc claims checked against the code:**
  - Bypass semantics: migration `20261205120000…sql:112-132` and handler `cloud-create-job.handler.ts:138-202`.
  - The usage line, written on every call: `providers.ts:391-404`.
  - The billing Sentry alert at level `error`: `index.ts:240`.
  - "Cloud AI is temporarily unavailable": `enhance-strings.ts:265`.
  - `resolveOpenAiBaseUrl`: `openai-images.ts:401`.
  - The spec reads `DB_WEBHOOK_SECRET` back from `supabase/functions/.env`: `openai-stub.ts:176`.
  - `read_cloud_usage()` exists.
  - F1/F2 in the smoke doc are the webhook failures, so "F1 and F2 do not apply" to the sync path is right.
- The §7 rollout entry writes `npx supabase db push --linked --dry-run`. That matches the earlier §7 entries. The plan's step 1 left out `--linked`, so the doc is the more precise of the two.
- The guides also dropped their "noticeably cleaner" and "far more cleanly" quality claims. That stays within "neutral wording" and agrees with `idea-notes.md`, which says the quality claim is not demonstrated.
- **Safety**: no secret values. The new text names only the OpenAI project, the dashboard controls and the balance, the same level of detail as the existing Replicate §7.
- **Frozen evidence**: no record added here binds a branch commit SHA (lesson _Never bind sealed or frozen evidence to a branch commit SHA_).
- **Mutation check skipped**: this is a docs-only phase, and no code behind a `test-plan.md` §2 risk changed.
- **Lessons**: 37 of 41 entries name `impl-review`. I read whole the blocks that bear on a docs-only phase: stale pointers, frozen evidence vs branch SHAs, the admission gate, check output and self-justifying comments. I set the rest aside by title because none touches this diff: Realtime, RLS, Edge runtime, CI images, Wrangler pin and structured output.
- **Automated checks**:
  - 6.1 `npm run format:check` → exit 0 ("All matched files use Prettier code style!").
  - 6.2 `grep -n -i -e "today only \`replicate\`" -e "today only \`bread\`" AGENTS.md supabase/functions/enhance/providers.ts` → exit 1 with no matches, which the plan expects after Phases 3 and 6.
