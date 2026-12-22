<!-- IMPL-REVIEW-REPORT -->

# Implementation Review: MAXIM as the Replicate Cloud AI path

- **Plan**: `context/changes/maxim-cloud-path/plan.md`
- **Scope**: Phase 5 (phases 1–9) and verification of the Phase 4 fixes in `7dd5a6f`
- **Session**: fresh
- **Base**: `419d400face26efcaa979b9fedc6549a79c5aa9d` (explicit)
- **Head**: `fc0a8b2149b9a721906df4df6797712de2d3ccfc`
- **Worktree**: excluded
- **Checks ran at**: `fc0a8b2149b9a721906df4df6797712de2d3ccfc`
- **Manual acceptance**: 0 of 2 confirmed — pending: 5.5, 5.6
- **Date**: 2026-12-22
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

### F1 — The first MAXIM result can use the previous gamma

- **Severity**: ⚠️ WARNING
- **Impact**: 🔎 MEDIUM — real tradeoff; pause to reason through it
- **Dimension**: Plan Adherence
- **Location**: `src/components/enhance/EnhanceWorkspace.tsx:345`
- **Detail**: The Live re-tune definition requires the first render to use the current setting if the slider moved before the result arrived. The workspace passes only the 350 ms debounced value. If the slider moves from 1.2 to 1.8 just before `cloudBlob` arrives, the hook starts the first JPEG at 1.2. If it finishes before the timer, the hook publishes it and the workspace immediately enables the preview and Download (`useCloudGamma.ts:89–95`, `EnhanceWorkspace.tsx:364–372`). The latest-render gate cannot prevent this because the 1.8 render has yet to start. A user can download the earlier exposure before the correction arrives.
- **Fix**: Select the live gamma for the first render of each raw blob and keep the 350 ms debounce for later re-tunes. Cover result arrival during the debounce window and assert the gamma of the first published image.
  - Strength: Meets the first-render requirement while keeping later encoding throttled.
  - Tradeoff: The hook needs to distinguish first publication per blob from re-tuning.
  - Confidence: HIGH — the workspace and hook dependencies expose the ordering directly.
  - Blind spot: The visible duration depends on decode and encode timing in the browser.
- **Decision**: FIXED — owner decision 2026-12-22: the lifecycle moved into `createGammaPipeline` (`cloud-gamma.client.ts`), which `useCloudGamma` drives with the slider's live gamma and `debounceMs`. The first render of each raw result starts at once (a 0 ms schedule) with the current gamma; later moves of the same result wait 350 ms and render only the last. Tests: `createGammaPipeline renders a new result at once…` and `…renders the same result at once again after a discard`; a break that debounces the first render turns both red.

### F2 — The raw fallback can request storage again

- **Severity**: ⚠️ WARNING
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Safety & Quality
- **Location**: `src/components/hooks/useCloudGamma.ts:73`
- **Detail**: The fallback publishes the cached raw blob for Download, but sets the preview URL to `afterUrl`. On MAXIM, `useCloudJob.ts:345–351,395–400` supplies the signed storage URL with a 300 s lifetime (`:82`). The comparison slider assigns it to an image source (`BeforeAfterSlider.tsx:98`). A failed re-tune after a JPEG was displayed can make the browser request the raw result again. If the browser needs the network after expiry, the preview can break while Download still has the raw PNG. The plan requires the re-tune to stay local and both controls to use the same bytes.
- **Fix**: Mint a managed object URL from the fallback blob too, then assert that the preview renders from the cached PNG when the signed URL is unavailable.
- **Decision**: FIXED — owner decision 2026-12-22: every published image gets its own object URL, the fallback's raw PNG included, so the preview never uses the signed storage URL. Test: `…shows a fallback from the cached raw PNG through its own object URL, never the signed URL (F2)`; a break that leaves the fallback unminted turns it red.

### F3 — Start over retains the discarded MAXIM result in memory

- **Severity**: 🔎 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Safety & Quality
- **Location**: `src/components/hooks/useCloudGamma.ts:62`
- **Detail**: The no-result branch cancels in-flight renders and revokes the URL, but it leaves `published` holding the raw and rendered blobs. That strong raw-blob reference keeps the corresponding `decodedPixels` WeakMap entry live (`cloud-gamma.client.ts:97–114`), including approximately 7 MiB of pixels at 1536 × 1152, while the workspace is idle. After a fallback, `warnedForRef` can also retain an earlier raw blob after a later job succeeds. Retention is bounded, but it carries the previous job's buffers into the next photo load.
- **Fix**: Clear the published payload when the raw result is discarded and use weak blob identity for warning deduplication.
- **Decision**: FIXED — owner decision 2026-12-22: `discard()` cancels a pending render, revokes the shown URL, forgets the started result and publishes null, so the hook holds no payload of a discarded result; the fallback warning dedup is a `WeakSet<Blob>`. Test: `…on discard drops the payload, revokes the shown URL and never publishes a pending render (F3)`; breaks that skip the null publish, the revoke or the timer cancel each turn it red.

### F4 — The cancellation test misses stale tokens from overlapping renders

- **Severity**: 🔎 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Safety & Quality
- **Location**: `tests/cloud-gamma.test.ts:91`
- **Detail**: For risk R6's completed-result display, the scoped Stryker run found that changing either `++latest` in `begin()` or `latest++` in `cancel()` to decrement survives. Each mutation can make the older of two issued tokens current again after cancellation. For example, two begins issue 1 and 2, then the mutated cancel returns the counter to 1. The single-token cancellation case and the uncancelled two-render case pass independently. Production increments in both places, so this is a coverage gap.
- **Fix**: Issue two tokens, cancel, and assert that neither in-flight render can publish.
- **Decision**: FIXED — owner decision 2026-12-22: `createLatestGate discards both overlapping renders after cancel (Phase 5 review F4)` issues two tokens, cancels and asserts neither is current; a break that decrements in `cancel()` turns it red. A scoped Stryker run on `cloud-gamma.client.ts:49-205` after the fixes: 60 killed, 4 survived, 1 without coverage, all cosmetic or equivalent (`trim`, `\s` vs `\s+`, the length boundary at exactly 160, revoking a null URL, and a default reason that is never reached).

## Review Notes

- **Bookkeeping in diff**: `context/changes/maxim-cloud-path/plan.md`, `context/changes/maxim-cloud-path/change.md`, and `context/changes/maxim-cloud-path/reviews/impl-review-phase-4-419d400.md`. The uncommitted SHA write-back and conductor note are excluded.
- **Phase 4 F1 — resolved.** `needsMaximSample` requires both MAXIM mode and the Cloud engine (`param-panel-helpers.ts:60–62`). The exact sampling effect checks that predicate and skips an object URL it already sampled, even if sampling failed (`EnhanceWorkspace.tsx:227–254`). Toggling engines cancels a pending decode callback. Reset clears the sample record (`:416`). The regular canvas analysis is separate and depends only on the source URL (`:192–221`). The helper tests cover Local on every mode and Cloud on every mode.
- **Phase 4 F2 — resolved.** The exact sampler's catch sends the warning `maxim auto sample failed: canvas estimate kept`, with dimensions and the error class, then records null stats for that photo (`EnhanceWorkspace.tsx:234–251`). Both initial analysis (`:202–209`) and `applyAuto` (`:460–467`) select through `maximAutoStats`, which falls back to the current photo's canvas stats when the sample is missing, failed, or belongs to a different URL. The helper tests cover all three fallbacks and the exact sample on success. These checks cover sample failure after source decode.
- **Phase 5 scope**: The LUT copies RGB through the lookup and preserves alpha and the original buffer. The browser processor caches the decoded pixels per raw blob, closes the bitmap, and encodes JPEG at 0.92 even at gamma 1.0. On successful renders the slider and Download are fed from the same published outcome. The disabled hook passes Bread and Sunburst results through. Slider and Auto handlers change client state and never call create-job. Findings F1 and F2 cover the distinct first-render and fallback exceptions to the planned behavior.
- **5.1** — `npx vitest run tests/image-helpers.test.ts tests/cloud-gamma.test.ts` exited 0, with 23 tests in 2 files. The separate run including `tests/param-panel-helpers.test.ts` exited 0 with 41 tests in 3 files.
- **5.2** — `npm run test:unit` exited 0, with 790 tests in 42 files.
- **5.3** — `npm run typecheck && npm run lint` exited 0. ESLint reported 0 errors and 104 warnings.
- **5.4** — `npm run build && grep -rl "gammaFallbackNote\|up to about 8 minutes" dist/client/_astro/` exited 0 in a clean source export of the reviewed commit. Both markers were verified in the emitted JavaScript chunk `EnhanceWorkspace.Y5iOrNJu.js`.
- **Acceptance state** — `acceptance-state.sh` exited 0. Rows 5.5 and 5.6 are pending by owner decision until the Phase 6 stub exists. Row 4.5 is pending because Phase 5 changed `EnhanceWorkspace.tsx` on its declared surface. The parameter panel wiring is unchanged between `7dd5a6f` and `fc0a8b2`. Row 4.6 is current.
- **Mutation** — R6 maps to the new completed-result publication and readiness code through the plan's result and re-tune definitions. A Stryker run limited to `cloud-gamma.client.ts:62–92`, `useCloudGamma.ts:60–122`, and `EnhanceWorkspace.tsx:345–372` exited 0. It killed 14 mutants. Both survivors are covered by F4. The hook and workspace had 112 mutants without unit coverage, including result gating, fallback routing and cancellation. The Phase 6 stub is the planned browser verification of that wiring.
- The implementation review filter selected 37 of 41 lessons. The relevant rules were visible fallback behavior and reliable display of a completed Cloud result.

## Re-review 2 (2026-12-22)

- **Scope**: Phase 5 (phases 1–9), fix commit only
- **Session**: fresh
- **Base**: `fc0a8b2149b9a721906df4df6797712de2d3ccfc` (previous round)
- **Head**: `6b78d8aeef9319ad617e24a1eae950ed8dd30a89`
- **Worktree**: excluded
- **Checks ran at**: `6b78d8aeef9319ad617e24a1eae950ed8dd30a89`
- **Manual acceptance**: 0 of 2 confirmed — pending: 5.5, 5.6
- **Verdict**: NEEDS ATTENTION
- **Findings**: 0 critical, 1 warning, 0 observations
- **Closes**: F1, F2, F3, F4

### F5 — An older render can publish while the newest setting is waiting

- **Severity**: ⚠️ WARNING
- **Impact**: 🔎 MEDIUM — real tradeoff; pause to reason through it
- **Dimension**: Plan Adherence
- **Location**: src/lib/services/cloud-gamma.client.ts:191
- **Detail**: The Live re-tune definition requires a render to be discarded if gamma changes while it is in flight. `request()` cancels the previous timer but leaves the current render's token valid until the replacement timer calls `start()` (`:157–162,191–196`). I ran the committed pipeline with controlled timers and deferred renders. It published 1.0, started a re-tune to 1.2, then queued 1.8. Completing 1.2 during the 350 ms wait published 1.2 before 1.8 eventually replaced it. The workspace uses the published bytes for both preview and Download, so the intermediate exposure is visible and downloadable. The existing out-of-order test starts both renders before resolving them (`tests/cloud-gamma.test.ts:210`), which misses this interval.
- **Fix**: Advance the publication token when a new request arrives and have its scheduled render use that token. Keep the last published image visible until the newest render completes. Assert that an older completion during the debounce never publishes.
  - Strength: Discards stale work immediately while preserving the debounce and a visible result.
  - Tradeoff: Publication validity follows requests, including those whose timer has yet to fire.
  - Confidence: HIGH — reproduced against the committed pipeline with controlled timing.
  - Blind spot: The browser duration depends on image decode and encode timing.
- **Decision**: FIXED — owner decision 2026-12-22: `request()` now invalidates the render in flight (`gate.cancel()`) before it schedules the new one, so an older completion during the debounce is dropped before its URL is minted; the shown image stays until the newest render lands. Test written first and seen red on 6b78d8a (`expected [ 1, 1.2 ] to deeply equal [ 1 ]`): `createGammaPipeline drops a render in flight as soon as the slider moves again, keeping the shown image (F5)`, which also asserts only two URLs are minted.

### Verification of F1–F4

- **F1 — resolved for a slider change before result arrival.** The workspace now passes `maximParams.gamma` and the 350 ms delay (`EnhanceWorkspace.tsx:345–355`). The hook forwards the live value (`useCloudGamma.ts:80–86`), and the pipeline schedules a new blob at 0 ms. The unit test verifies that the first publication uses the requested 1.8 gamma (`tests/cloud-gamma.test.ts:185–193)). F5 covers the separate case where the slider moves after a render has started.
- **F2 — resolved.** The pipeline mints the preview URL from the same outcome blob it publishes for Download (`cloud-gamma.client.ts:161–177`). The fallback test asserts that the cached raw PNG is passed to the URL factory and is also the downloadable payload (`tests/cloud-gamma.test.ts:224–235`). The signed URL goes through the hook only when disabled (`useCloudGamma.ts:96–98`).
- **F3 — resolved.** Discard cancels the timer, invalidates the render, clears the remembered raw blob, revokes the active URL and publishes null (`cloud-gamma.client.ts:181–201`). Fallback deduplication uses a `WeakSet<Blob>` (`:155`). The discard unit test passed. A separate controlled probe finished an already-started render after discard and confirmed that the final publication stayed null.
- **F4 — resolved.** The new test issues two tokens and asserts both are stale after cancellation (`tests/cloud-gamma.test.ts:113–120`). The independent Stryker run confirmed that this test kills both increment-to-decrement mutations from the first review.

### Review Notes

- **Bookkeeping in diff**: `context/changes/maxim-cloud-path/plan.md`, `context/changes/maxim-cloud-path/change.md`, and the committed first round of this report. The dated owner decision updates Phase 5 §§3–4 to use live gamma, an internal debounce, and a local raw fallback.
- **5.1** — `npx vitest run tests/image-helpers.test.ts tests/cloud-gamma.test.ts` exited 0 with 33 tests in 2 files.
- **5.2** — `npm run test:unit` exited 0 with 800 tests in 42 files.
- **5.3** — `npm run typecheck && npm run lint` exited 0. ESLint reported 0 errors and 104 warnings.
- **5.4** — `npm run build && grep -rl "gammaFallbackNote\|up to about 8 minutes" dist/client/_astro/` exited 0 in a clean source export. Both copy strings are in the emitted JavaScript chunk `EnhanceWorkspace.g4id8wmg.js`.
- **Acceptance state** — `acceptance-state.sh` exited 0. Rows 5.5 and 5.6 remain pending until the Phase 6 stub, as the owner decided.
- **Mutation** — R6 maps to publication of a completed Cloud result. Scoped Stryker on `cloud-gamma.client.ts:49–205` exited 0 with 60 killed, 4 survived and 1 without coverage. The survivors alter whitespace cleanup, truncation at exactly 160 characters, or revocation of a null URL, which does not identify a live object URL. The uncovered default warning reason is unreachable with the production renderer, which supplies a reason on fallback. No additional finding from these five mutants.

## Re-review 3 (2026-12-22)

- **Scope**: Phase 5 (phases 1–9), fix commit only
- **Session**: fresh
- **Base**: `6b78d8aeef9319ad617e24a1eae950ed8dd30a89` (previous round)
- **Head**: `9e3b822a59c8fab3734322328417f52166074471`
- **Worktree**: excluded
- **Checks ran at**: `9e3b822a59c8fab3734322328417f52166074471`
- **Manual acceptance**: 0 of 2 confirmed — pending: 5.5, 5.6
- **Verdict**: APPROVED
- **Findings**: 0 critical, 0 warnings, 0 observations
- **Closes**: F5

None.

- **Bookkeeping in diff**: `context/changes/maxim-cloud-path/change.md` records the owner decision. This report carries the prior round's F5 decision.
- **F5 — resolved.** `request()` invalidates the in-flight token before scheduling the replacement (`cloud-gamma.client.ts:192–200`). The result handler checks that token before minting a URL or publishing (`:161–177`). An independent probe against both revisions finished gamma 1.2 while 1.8 was waiting out the 350 ms debounce. The base published `[1.0, 1.2, 1.8]`. The fix published `[1.0, 1.8]` and revoked the 1.0 URL only when 1.8 replaced it. The committed regression test at `tests/cloud-gamma.test.ts:224` passes and also asserts that only two URLs are minted.
- **Gate** — Rows 5.1–5.4 exited 0. Targeted Vitest passed 34 tests in 2 files. The full unit suite passed 801 tests in 42 files. Typecheck and lint passed with 0 errors and 104 lint warnings. The isolated production build and copy check passed, with both strings in `EnhanceWorkspace.Dr1Uo1bM.js`. The acceptance script confirmed 5.5 and 5.6 are pending.
- **Mutation** — For R6's completed-result publication, Stryker on `cloud-gamma.client.ts:157–201` exited 0 with 24 killed, 1 survived, and 1 without coverage. The survivor calls revocation with null when no URL exists. The uncovered default warning string is unreachable with the production renderer. Neither changes the result shown.
