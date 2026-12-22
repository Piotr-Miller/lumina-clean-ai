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
