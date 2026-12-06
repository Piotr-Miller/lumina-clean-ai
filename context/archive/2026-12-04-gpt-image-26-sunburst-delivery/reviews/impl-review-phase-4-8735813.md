<!-- IMPL-REVIEW-REPORT -->

# Implementation Review: GPT-Image-2.6 Sunburst Delivery

- **Plan**: `context/changes/gpt-image-26-sunburst-delivery/plan.md`
- **Scope**: Phase 4 (phases 1–7)
- **Session**: fresh
- **Base**: `fdc74f06535cbc1fd467dd3df62435786f118677` (Progress, parent of Phase 4 after the Phase 3 fixes and acceptance record)
- **Head**: `87358130269484a08dbe39de27a8f72e0c90a627`
- **Worktree**: excluded
- **Checks ran at**: `87358130269484a08dbe39de27a8f72e0c90a627`
- **Manual acceptance**: 0 of 2 confirmed — pending: `4.5`, `4.6`
- **Date**: 2026-12-05
- **Verdict**: NEEDS ATTENTION
- **Findings**: 0 critical, 2 warnings, 2 observations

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

### F1 — An active-path lookup can stall the entire landing page

- **Severity**: ⚠️ WARNING
- **Impact**: 🔎 MEDIUM — real tradeoff; pause to reason through it
- **Dimension**: Safety & Quality
- **Location**: `src/lib/services/cloud-path.service.ts:17`
- **Detail**: `src/pages/index.astro:45` awaits this lookup on every request, including anonymous visits that only use Local. The query has no deadline. The installed PostgREST client can retry GET failures, and the fallback runs only once the query settles. A local probe using the installed SDK and an injected fetch received no abort signal, was still pending at the probe deadline, and returned `null` after the fetch settled. A slow or stalled Cloud path lookup can therefore delay the first render and access to Local.
- **Fix**: Add a deadline to this query using an abort signal. Keep the existing logged `null` fallback and test it with a stalled fetch. [Supabase `abortSignal` reference](https://supabase.com/docs/reference/javascript/using-modifiers-abortsignal)
  - Strength: Bounds the new dependency on the landing page while retaining the per-request path lookup and the current submission guard.
  - Tradeoff: Cloud appears unavailable for that page load if a healthy query exceeds the chosen deadline.
  - Confidence: HIGH — the page awaits the query and the injected-fetch probe confirmed it has no signal.
  - Blind spot: Production lookup latency was not measured, so the exact deadline needs a judgement call.
- **Decision**: FIXED — the active-path query aborts at 1,500 ms and skips SDK retries. The regression test uses the installed Supabase client with a fetch that stalls until aborted. Siblings: Edge `/start` lookup already has a deadline, admin path listing serves a separate authenticated page with no Local fallback. Reopened: none.

### F2 — Resizing can admit photos above the documented 3:1 limit

- **Severity**: ⚠️ WARNING
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Plan Adherence
- **Location**: `src/lib/engines/redraw-bound.ts:67`
- **Detail**: The plan's Request size definition says the browser refuses photos over 3:1, and the Sunburst FAQ advertises that limit. The implementation checks the rounded redraw dimensions. A 12,001×4,000 original passes because the redraw is exactly 6,000×2,000. The test at `tests/canvas-redraw-bound.test.ts:154` explicitly expects admission. The post-redraw check is still needed for agreement with Edge, which sees the resized JPEG.
- **Fix**: Apply the shared aspect limit to the decoded original as well as validating the redraw. Test over-limit and exactly-3:1 originals in both orientations.
- **Decision**: FIXED — the browser checks both original and planned upload dimensions with the shared rule. Boundary tests cover exactly 3:1 and just above in both orientations. Siblings: the canvas and upload entry points use this check and their comments now describe it, Edge already validates the JPEG dimensions it receives. Reopened: none.

### F3 — The resolution note misreports the uploaded size

- **Severity**: ℹ️ OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Safety & Quality
- **Location**: `src/components/enhance/EnhanceWorkspace.tsx:557`
- **Detail**: The caption uses dimensions from the original preview at `EnhanceWorkspace.tsx:159` and labels them “Uploaded” at `src/lib/enhance-strings.ts:179`. Sunburst sends a bounded JPEG. For example, an 8,000×6,000 original is uploaded at 4,000×3,000, yet the caption reports an 8,000×6,000 upload.
- **Fix**: Label the Sunburst dimensions “Original” so the caption describes the image shown in the comparison. Preserve Bread's existing caption.
- **Decision**: FIXED — the result caption says “Original” for Sunburst. Siblings: Bread still displays “Uploaded” through the same formatter and Local has no Cloud resolution caption. Reopened: none.

### F4 — The slow hint gives a one-minute upper bound

- **Severity**: ℹ️ OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Plan Adherence
- **Location**: `src/lib/enhance-strings.ts:122`
- **Detail**: The in-progress hint says “up to a minute.” The OpenAI call itself can run for 120 seconds (`supabase/functions/enhance/openai-images.ts:56`), and the watchdog allows longer. A user can still legitimately see the hint after its stated limit has passed.
- **Fix**: Use a neutral wait message without a maximum duration.
- **Decision**: FIXED — the in-progress message uses open-ended wait copy. Siblings: the Sunburst FAQ describes the usual duration, and the Bread cold-start hint applies to its separate provider lifecycle. Reopened: none.

## Review Notes

- **Bookkeeping in diff**: `context/changes/gpt-image-26-sunburst-delivery/plan.md`.
- The excluded local plan edit adds the `8735813` suffix to Progress rows `4.1`–`4.4`. It was read for workflow metadata. There were no code overlays.
- Read 37 of 41 lessons whose applicability includes implementation review. Relevant checks included server-only privilege, fallback observability and the watchdog's terminal failure path.
- The existing `useCloudJob` already calls `deriveDisplayError`. Phase 4 changed the mapper and preserved that integration, along with Bread's request parameters and the navigation and Realtime state transitions. The badge, redraw helper, prop type and landing-copy tests implement the planned behavior.
- `4.1` `npm run test:unit` exited 0 with `Test Files 38 passed (38)` and `Tests 642 passed (642)`.
- `4.2` `npm run typecheck` exited 0 after `tsc --noEmit` with no diagnostics.
- `4.3` `npm run lint` exited 0 with `0 errors, 102 warnings`.
- `4.4` `npm run build && grep -rl "Generative edit" dist/` exited 0. Output included `[build] Complete!` and `dist/client/_astro/EnhanceWorkspace.D4d6YM2i.js`. That client bundle was newly written during verification. The local build ran without Sentry release credentials.
- The risk map's R1 requires a stalled job to surface a terminal failure. Phase 4's error mapper controls the visible failure copy, including the watchdog timeout covered by plan criterion `4.1` and the research follow-up on provider timeouts. Stryker ran on `src/components/hooks/cloud-job-decisions.ts:141-151` with a fresh incremental file. Exit 0, 20 killed, 1 survivor. The survivor bypasses the explicit null comparison while leaving `Object.hasOwn` in place. The map has no `"null"` key, so null still falls through to the same message. There is no additional finding.
- Acceptance-state confirmed `4.5` and `4.6` are pending owner review. Browser consent, EXIF removal and real result delivery are covered by the planned Phase 5 browser check and later hosted pilot.
- Triage verification on the working tree: both new regression assertions failed on unpatched code and passed after the fixes. All 643 unit tests passed, typecheck passed, and lint reported zero errors and 102 warnings. The fresh production bundle `dist/client/_astro/EnhanceWorkspace.D3g8c4rG.js` contains the generative label and revised wait copy. Acceptance-state reported no confirmations to reopen.
