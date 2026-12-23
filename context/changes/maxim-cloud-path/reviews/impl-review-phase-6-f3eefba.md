<!-- IMPL-REVIEW-REPORT -->

# Implementation Review: MAXIM as the Replicate Cloud AI path

- **Plan**: `context/changes/maxim-cloud-path/plan.md`
- **Scope**: Phase 6 (phases 1–9)
- **Session**: fresh
- **Base**: `9e3b822a59c8fab3734322328417f52166074471` (explicit)
- **Head**: `f3eefba1640d8e2b0fda26cafea1aaa3be6e0d1e`
- **Worktree**: excluded
- **Checks ran at**: `f3eefba1640d8e2b0fda26cafea1aaa3be6e0d1e`
- **Manual acceptance**: 1 of 1 confirmed
- **Date**: 2026-12-23
- **Verdict**: NEEDS ATTENTION
- **Findings**: 0 critical, 2 warnings, 1 observation

## Verdicts

| Dimension           | Verdict |
| ------------------- | ------- |
| Plan Adherence      | WARNING |
| Scope Discipline    | PASS    |
| Safety & Quality    | WARNING |
| Architecture        | PASS    |
| Pattern Consistency | WARNING |
| Success Criteria    | PASS    |

## Findings

### F1 — Cleanup restores the policy values but changes the original rows

- **Severity**: ⚠️ WARNING
- **Impact**: 🔎 MEDIUM — real tradeoff; pause to reason through it
- **Dimension**: Plan Adherence
- **Location**: `tests/e2e/maxim-denoise-path.spec.ts:177`
- **Detail**: An ordinary assertion failure reaches `afterEach`, and the saved snapshot lets it reactivate Bread before restoring MAXIM's original limits and enabled flag. However, cleanup rewrites every path, including unchanged Sunburst, through `update_cloud_path` with `p_admin: null` (`:114–125,199–202`). The RPC sets `updated_by` to null, and the triggers advance `revision` and `updated_at` on each write (`20261203113101_cloud_policy_revisions.sql:7–27,72–90`, `20261127120000_cloud_paths_and_db_caps.sql:101–104`). This falls short of the plan's exact restoration contract and invalidates revision tokens for rows the spec did not need to touch. A rejected fixture close or a timed-out job cleanup can prevent path restoration because it is last in the same hook. The storage and job cleanup calls also ignore returned errors (`:184–195`), so temporary data can remain without a teardown error.
- **Fix**: Make path restoration independent of fixture and job cleanup, report teardown errors, and restore only the settings this test changed on a disposable stack with known audit and revision behavior.
  - Strength: Protects the following run's baseline and avoids rewriting unaffected rows.
  - Tradeoff: Preserving every database column exactly would require isolating the database rather than replaying edits through the admin RPC.
  - Confidence: HIGH — the hook ordering and database triggers determine the effects.
  - Blind spot: I reviewed the failure path in code and did not force a teardown failure against the shared stack.
- **Decision**: ACCEPTED — owner decision 2026-12-23: fixed once for every cloud spec, follow-ups/review-fixes.md #1

### F2 — The spec assumes automatic provider dispatch is disabled

- **Severity**: ⚠️ WARNING
- **Impact**: 🔎 MEDIUM — real tradeoff; pause to reason through it
- **Dimension**: Safety & Quality
- **Location**: `tests/e2e/maxim-denoise-path.spec.ts:225`
- **Detail**: The spec checks the seeded path state and Edge HTTP reachability, then enables an uncapped MAXIM path and submits via the real create-job route (`:225–253,296`). The claim that the DB trigger is inert depends on the local Vault configuration. If someone runs this after wiring a local live smoke, the insert can enqueue a real `/start` before the spec flips the row. The DB checks for nonempty `edge_function_url` and `db_webhook_secret` (`20260608120000_jobs_webhook_vault.sql:33–49`), and the provider can call Replicate if the served function also has a token. The loopback URL guard protects the database target and does not establish that the model is stubbed.
- **Fix**: Make an isolated stack with inert automatic dispatch a verified prerequisite before the first create-job request.
  - Strength: Enforces the E2E rule against real provider calls before a billable action can start.
  - Tradeoff: The local runner needs a read-only preflight or a disposable stack that guarantees the invariant.
  - Confidence: HIGH — the trigger and the spec's setup make the distinction explicit.
  - Blind spot: The inspected local stack had neither Vault entry. This is a risk for other local configurations.
- **Decision**: ACCEPTED — owner decision 2026-12-23: fixed once for every cloud spec, follow-ups/review-fixes.md #2

### F3 — The wrapper drops or duplicates names on multiple thumbs

- **Severity**: 🔎 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Pattern Consistency
- **Location**: `src/components/ui/slider.tsx:51`
- **Detail**: Before the change, Radix names two thumbs “Minimum” and “Maximum”. The new wrapper supplies the same explicit label to both, or supplies an undefined prop that overrides the Radix defaults. A Chromium comparison of the two revisions showed “Range” twice with an explicit label and two unnamed sliders without one. All current callers are single thumb and benefit from the fix.
- **Fix**: Keep Radix's per-thumb labels for multi-thumb controls, or expose distinct names for each thumb.
- **Decision**: ACCEPTED — owner decision 2026-12-23: no current multi-thumb caller, follow-ups/review-fixes.md #3

## Review Notes

- **Bookkeeping in diff**: `plan.md`, `change.md`, and the Phase 5 review under this change. Lead's working-tree SHA write-back and 6.3 acceptance mark were read only for progress. Concurrent local acceptance files are outside the review boundary.
- **E2E anti-patterns**: The assertions target real behavior. Locators use roles, labels and text grounded in app source. No CSS locators or `waitForTimeout`. The test establishes its own path, opens its own page, identifies its own job by the create response, and cleans up that row and prefix. It uses the seeded Bread-active fixture and the default authenticated storage state. The chained project prevents parallel path switches and port 8787 collisions within one invocation. See F1 for cleanup limits and F2 for the stub precondition.
- **Risk coverage**: The spec reads the actual continued signed PUT body, checks MIME and the complete PNG signature, asserts 1536 × 1152, and rejects ancillary chunk types and the EXIF Make marker (`:281–320`). It completes a signed stub callback, measures the rendered after-image against the raw stub, then presses Home on the named brightness slider and requires real darkening, a changed source, and exactly one create-job POST from page load through the completed re-render (`:322–381`). Skipping redraw would fail the upload check. Skipping gamma would fail the luminance threshold. The request assertion tests the specific create-job guarantee.
- **Independent Chromium probe**: The committed redraw and gamma functions produced PNG signature `89504e470d0a1a0a`, 1536 × 1152 and only IHDR, IDAT and IEND with the committed upload fixture. Mean luma was 28.22 for the raw stub, 72.15 at Auto gamma 1.8, and 27.60 at gamma 1.0. This verifies the fixture margins separately from the full network flow.
- **Slider callers**: `ParameterPanel.tsx:133–147` is the only wrapper caller. It passes one value and a distinct label per control. Chromium showed named brightness and smoothing controls for Local, brightness and denoise strength for Bread, and one brightness control for MAXIM. Sunburst hides the parameter panel. No current consumer or test depends on a root `aria-label`. The comparison slider has its own role and implementation, so the existing north-star and Sunburst locators remain separate. Parameter helper tests do not assert DOM accessibility.
- **Fixture provenance and tag 6**: Pillow 12.3.0 reproduced both committed binaries byte for byte from the README's synthetic drawing recipe. ExifTool verified Make, Model, GPS and 2048 × 1536, with no Orientation tag. The fixtures are synthetic inputs rather than photographs under the AGENTS.md provenance rule. This spec leaves a MAXIM orientation coverage gap because GPS stripping and upright pixels are separate guarantees. The existing tag-6 browser test covers the Bread upload route. A separate Chromium probe of the MAXIM redraw using a temporary synthetic tag-6 input produced an upright 1152 × 1536 PNG with the amber marker at the expected rotated position. That result does not add automated orientation coverage to this spec.
- **6.1 and 6.2**: Lead's progress records both as passed. I independently verified Playwright discovery for both commands, 12 tests in 10 files with MAXIM in `cloud-maxim` only. Browser execution was not rerun: the shared local Cloud policy was paused and the Edge probe timed out. Typecheck exited 0 and the unit suite passed 801 tests in 42 files.
- **6.3**: The acceptance script exited 0 and reports current at `f3eefba`. I inspected where both deliberate breaks would fail. I did not edit or stage the deliberate breaks.
- **Mutation**: The Phase 6 risk maps to the browser upload and completed-result flow (R1 and R6). This diff adds Playwright assertions and changes accessible labels. It does not change the upload or completion logic under Vitest, so the scoped Stryker gate does not apply.
