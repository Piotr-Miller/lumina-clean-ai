<!-- IMPL-REVIEW-REPORT -->

# Implementation Review: Deterministic Local Auto sample — Implementation Plan

- **Plan**: context/changes/local-auto-deterministic-sample/plan.md
- **Scope**: full
- **Session**: fresh (a fresh-context subagent of the implementing session; it did not write the reviewed code)
- **Base**: 20c443e682831c5578996654ebbf191f990d02ed (merge-base)
- **Head**: be2bdfa4f42519958f21ea469dcc1bebbd48a2c8 (reviewed as branch commit 90e36d7; the rebase merge of #427 gave it this SHA, same tree)
- **Worktree**: included(context/changes/local-auto-deterministic-sample/plan.md, context/changes/local-auto-deterministic-sample/change.md)
- **Checks ran at**: be2bdfa4f42519958f21ea469dcc1bebbd48a2c8 (then branch HEAD 90e36d7, the working checkout)
- **Manual acceptance**: 0 of 2 confirmed — pending: 3.8, 3.9
- **Date**: 2026-12-26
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
| Success Criteria    | WARNING |

The verdict is NEEDS ATTENTION because four dimensions are at WARNING. No finding is above WARNING. Three browser and build criteria (3.7, 4.1, 4.2) were not re-run in this review.

## Findings

### F1 — Two comments still say MAXIM's Auto uses a different sample from Local's

- **Severity**: ⚠️ WARNING
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Plan Adherence
- **Location**: src/lib/engines/auto-params.ts:186-190; tests/auto-params.test.ts:217-220
- **Detail**: Phase 3 asks for every old claim outside the archive to be removed ("Every hit … belongs in this phase"). `recommendMaximGamma`'s doc comment still says "The workspace feeds it `sampleMaximLuma` stats … not canvas `sampleImageLuma` stats, so on one photo it can differ from Local's Auto by one p50 level". The `MAXIM Auto gamma` test block says "Only the sampler feeding it differs." Since 4354392 (branch commit 537b61e) the workspace feeds `recommendMaximGamma` the same `useAutoSample` stats as Local and Bread (`EnhanceWorkspace.tsx:210-212`, `applyAuto` at `:425-432`). The app no longer calls `sampleMaximLuma`, and MAXIM's Auto gamma now equals Local's. The plan's grep list (`Local keeps`, `canvas sample`, …) does not match either wording, so both comments survived. A reader of `auto-params.ts` would conclude that MAXIM and Local disagree by design.
- **Fix**: Rewrite both comments to say that MAXIM takes the same Auto sample as Local (the worker's exact sample, or the canvas fallback), so its gamma equals Local's Auto gamma. Re-grep for `p50 level` and `sampleMaximLuma stats`.
- **Decision**: FIXED — `aa3c84b` (both comments now say every engine reads the one sample, so MAXIM's Auto gamma equals Local's; owner triage 2026-12-26).

### F2 — A rule the plan does not define: values set by hand during the analysis survive Auto

- **Severity**: 🔵 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Scope Discipline
- **Location**: src/components/enhance/param-panel-helpers.ts:83; src/components/enhance/EnhanceWorkspace.tsx:205-212, :358-362
- **Detail**: The plan adds `waitsForAutoSample` only. The implementation adds two more things:
  - `withAutoKeepingOverrides`: a slider moved while the sample runs keeps its value when Auto lands.
  - In `handleAccepted`, the override sets are cleared on a new photo when Auto is on, so that the rule above starts clean.

  The p3 commit message explains this, and it is the rule MAXIM's late sample already followed, so it is benign and tested (`tests/param-panel-helpers.test.ts`). It is still a product behaviour for Local and Bread that is missing from both the plan's Definitions ("Enhance waits for Auto", degenerate-data column) and Changes Required. Acceptance 3.8 and the next review read the plan as ground truth.

- **Fix**: Add the rule to the "Enhance waits for Auto" row of Definitions and to Phase 3 "Helpers and copy" as an addendum.
- **Decision**: FIXED — owner decision 2026-12-26 ("Zostaw przesunięty"): the rule is kept and recorded in `plan.md` Definitions ("Slider moved during the analysis") and Desired End State; `change.md` Notes carries the pointer. No code change.

### F3 — Turning Auto back on before the sample lands does not clear the values set by hand, and Try again ignores the wait

- **Severity**: 🔵 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Safety & Quality
- **Location**: src/components/enhance/EnhanceWorkspace.tsx:425-427 (sibling: :704-712)
- **Detail**: `handleToggleAuto` documents "re-enabling it restores the recommendation for the current image". `applyAuto` now returns before clearing the override sets when `autoSample.stats` is null. The sequence that shows it:
  1. Select a photo with Auto on, then turn Auto off.
  2. Move Brightness.
  3. Turn Auto on again before the sample lands.
  4. When the sample lands, `handleAutoSampleLanded` keeps the hand-set gamma through `withAutoKeepingOverrides`.

  Auto then shows as on, but one slider does not hold Auto's value. The same toggle after the landing would reset it. A sibling path has the same gap: the error-state **Try again** button (`:704-712`) calls `submitCloud`, which returns silently while `waitingForAuto`, but the button is neither disabled nor relabelled. This is reachable only on the Convert-to-RGB path (Bread, disabled in production) or after an Auto-off submit followed by turning Auto on during the analysis.

- **Fix**: In `applyAuto`, clear the three override sets before the `if (!stats) return`. Add `waitingForAuto` to Try again's `disabled`.
- **Decision**: FIXED — `a00712b` (owner decision 2026-12-26, "Popraw F3 i F4"): `applyAuto` clears the overrides before the no-stats return; Try again waits and shows "Analyzing photo…". Checked in the built app with the worker script held: Brightness 1.5 → 1.6 by hand, Auto on, release → 1.4132; the old order kept 1.6.

### F4 — The fallback warning says "Auto used the canvas estimate" even when that estimate threw

- **Severity**: 🔵 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Safety & Quality
- **Location**: src/lib/engines/auto-sample.client.ts:153-162; src/components/hooks/useAutoSample.ts:69-74, :82-86
- **Detail**: `fallBack` calls `deps.report` before `deps.fallback()`. The hook's report sends the Sentry warning with `consequence: "Auto used the canvas estimate, which can differ by browser"`. When the canvas fallback then throws, the hook lands `stats: null` and logs only to the console. The one Sentry event therefore states a consequence that did not happen: Auto was not applied at all. This follows the plan's contract, which reports before the fallback, and needs a double failure (worker and canvas), so it is rare. Still, the project lesson "A check that cannot say what it found" is about exactly this kind of message.
- **Fix**: In the hook's `.catch`, send a second Sentry warning when a fallback had been reported ("the canvas fallback failed too; the sliders keep their values"), or move the report after the fallback's outcome.
- **Decision**: FIXED — `a00712b` (owner decision 2026-12-26): the fallback runs and the result settles first, then one report names the outcome (`canvas` / `none`) with a matching message and consequence; four mutations of it each turned `tests/auto-sample-client.test.ts` red.

### F5 — 4.2 (the staged deliberate break) has no recorded evidence

- **Severity**: 🔵 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Success Criteria
- **Location**: context/changes/local-auto-deterministic-sample/plan.md:284, :375
- **Detail**: Progress marks `4.2 The staged deliberate break turns it red — 90e36d7`, and the criterion says "`/rune-e2e` records the run". The p4 commit body, `change.md` and the change folder hold no record of the mutation, the red run or the green rerun. The commit body describes the spec's in-browser sanity check, which is a different safeguard. The logic is sound: with the hook on the canvas sample the slider would read 1.5643 against the expected 1.4132 (`tests/e2e/fixtures/README.md`). But a reviewer cannot tell a run from a stamp. 3.6 and 3.7 have evidence (the p3 commit body and the current `dist/`); 4.2 has none.
- **Fix**: Record the break (file mutated, the red assertion line, the green rerun) in `change.md` Notes or the PR body, or re-run it and record it.
- **Decision**: FIXED — `aa3c84b`: `evaluations/phase-4-deliberate-break.md` records the mutation, the red run, the restore, the green rerun and the 14/14 suite.

## Review Notes

- **Bookkeeping in diff**: context/changes/local-auto-deterministic-sample/research.md, context/changes/local-auto-deterministic-sample/plan-brief.md, context/changes/local-auto-deterministic-sample/evaluations/ (6 summaries, 6 results/*.json), worktree context/changes/local-auto-deterministic-sample/plan.md and change.md (untracked, carried)
- Lessons: 37 of 41 ledger entries apply to impl-review. The four that do not are the service-role module, the Windows CRLF baseline, ablating from the artifact, and counting what an author would fix. The priors that shaped this review were stale pointers (F1), the check that cannot say what it found (F4), best-effort integrations that degrade silently, and verifying islands under `wrangler dev`.
- Both review passes ran in this session, without sub-agents. The diff is about 1.1k lines of source and tests.
- Mutation check skipped: the change touches none of `context/foundation/test-plan.md` §2's six risks (cloud stall, auth gate, caps, IDOR, retention, watchdog), and neither `research.md` nor the plan maps it to one.
- **Checks run at HEAD be2bdfa** (branch commit 90e36d7 at the time) (each judged by exit status, output captured to a file):
  - 1.1 `npx vitest run tests/lanczos.test.ts tests/exact-sample.test.ts` — exit 0, 55 tests.
  - 2.1 `npx vitest run tests/auto-sample-client.test.ts` — exit 0, 17 tests.
  - 3.1 `npx vitest run tests/param-panel-helpers.test.ts` — exit 0, 20 tests.
  - 1.2/2.2/3.2 `npm run test:unit` — exit 0, 47 files, 955 tests.
  - 1.3/2.3/3.3 `npm run typecheck` — exit 0.
  - 1.4/2.4/3.4 `npm run lint` — exit 0, 104 warnings, none in a changed file (the planning baseline was 104).
  - 3.5 `git grep -n -e needsMaximSample -e maximAutoStats -e maximSampleRef -- src tests` — exit 1 (no matches), as expected.
  - `npx prettier --check` on the 20 changed source, test and script files — exit 0.
- **Not run in this review** (hard limits: port 4321, `dist/` and the local stack were in use): 3.6 `npm run build`, 3.7 `npx playwright test tests/e2e/maxim-denoise-path.spec.ts tests/e2e/north-star-cloud-result.spec.ts`, 4.1 `npx playwright test tests/e2e/local-auto-exact-sample.spec.ts`, 4.2 the staged break. For 3.6, a read-only look at the existing `dist/` found `dist/client/_astro/auto-sample.worker-nFaHPJqq.js` (4,949 B, written 13:50, after HEAD's 13:47 commit). It contains the worker's `OffscreenCanvas 2D context unavailable.` and `imageOrientation:"from-image"`, and the `EnhanceWorkspace` chunk constructs it with `{type:"module"}`. That build was not produced by this review.
- Benign drift, intent kept, not findings:
  - `analyzePhoto`'s `report(reason, error)` replaces the planned `report(reason, { width, height })`; the hook adds the integer size through `describeAutoSampleFallback`.
  - `useAutoSample` takes a third `onLanded` argument, which is what keeps "params before the wait clears" in one batch.
  - Each analysis gets its own worker instead of one lazy worker that is recreated after a cancel.
  - `decodeImageUrl` moved into `canvas-helpers.ts` so the hook can share it.
  - `scripts/spikes/local-auto-sampler.ts`, the evaluations' generator, was committed in p1. It reads only `test-photos/licensed/01`–`07` and `21`.
- Checked and found sound:
  - Strip-fed Lanczos parity for every pass combination. The horizontal window always spans rows 0..height on a whole-image resize.
  - Result keying: the derived `analyzing` status for a new URL, cancel on change or unmount, and dropped late results.
  - Params and the `ready` state are set in one batch.
  - Sunburst never waits.
  - The worker sends only the error class name.
  - The worker module is pure: `exact-sample`, `auto-params` and `lanczos` import no DOM, Sentry or `astro:env`.
- `idea-notes.md` lists "Web Worker" under the advanced local engine non-goal. The worker here only takes the Auto sample; the engine stays on the main thread (`local-engine.ts:5-6`), and the owner chose the worker on 2026-12-26. Nothing is stale.
- Manual 3.8 and 3.9 are `pending` according to `acceptance-state.sh` (exit 0). They are the owner's acceptance and do not lower the verdict.
