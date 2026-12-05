<!-- IMPL-REVIEW-REPORT -->

# Implementation Review: GPT-Image-2.6 Sunburst Delivery Implementation Plan

- **Plan**: context/changes/gpt-image-26-sunburst-delivery/plan.md
- **Scope**: Phase 2 (phases 1–7)
- **Session**: fresh
- **Base**: 83b6f07a4e14fb9d652de151a44c9ff505a4062b (Progress)
- **Head**: eaa4fc8ecfd3b180927deca03cb8500a21140b02
- **Worktree**: included(context/changes/gpt-image-26-sunburst-delivery/plan.md)
- **Checks ran at**: eaa4fc8ecfd3b180927deca03cb8500a21140b02
- **Manual acceptance**: 0 of 1 confirmed — pending: 2.4
- **Date**: 2026-12-05
- **Verdict**: NEEDS ATTENTION
- **Findings**: 0 critical, 3 warnings, 2 observations

## Verdicts

| Dimension           | Verdict |
| ------------------- | ------- |
| Plan Adherence      | WARNING |
| Scope Discipline    | WARNING |
| Safety & Quality    | WARNING |
| Architecture        | PASS    |
| Pattern Consistency | PASS    |
| Success Criteria    | PASS    |

## Findings

### F1 — The admin panel overstates what the pause controls stop

- **Severity**: ⚠️ WARNING
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Safety & Quality
- **Location**: src/components/admin/CloudAdminPanel.tsx:135
- **Detail**: The env banner says every submission gets the maintenance response. The DB checkbox and status at lines 250–258 say the database pause stops all admissions. The panel is restricted to the same allowlisted maintainers whose submissions can now pass both pauses. A maintainer can still start a paid job while relying on the panel's all-stop instructions. The global daily DB cap at line 265 works for every user because the admission function checks it after the bypass, including a cap of zero.
- **Fix**: Describe both controls as pausing public admission. Tell maintainers that their submissions remain subject to the DB limits and that a global daily DB cap of zero stops new admissions for everyone. Align the pause descriptions in `.env.example` and the planned Phase 6 documentation update.
- **Decision**: FIXED — panel env banner, DB-pause hint and banner, daily-cap hint and `.env.example` now say the pauses stop public admission, maintainers stay under the caps, and a daily job cap of 0 stops everyone. Phase 6 carries the documentation pointers.

### F2 — Automated tests leave the maintainer allowlist wiring unchecked

- **Severity**: ⚠️ WARNING
- **Impact**: 🔎 MEDIUM — real tradeoff; pause to reason through it
- **Dimension**: Safety & Quality
- **Location**: src/pages/api/enhance/cloud/create-job.ts:39
- **Detail**: The route currently derives `isAdmin` correctly from the verified session UUID and the server allowlist. The Phase 2 bypass tests pass `isAdmin` directly to the handler, and `tests/admin-access.test.ts` exercises the identity helpers alone. Stryker reported zero unit coverage for the route. The existing browser probe checks anonymous access and leaves the signed-in non-maintainer versus maintainer decision untested. This is the authorization link protecting Risk #2 and the env-pause boundary for Risk #3. Manual criterion `2.4` and hosted check `7.5(c)` still await verification.
- **Fix**: Exercise the actual POST route with a stubbed environment and Supabase client. Assert that an authenticated UUID outside the configured allowlist receives 503 before admission at env `0`, and that the configured UUID reaches the RPC with the bypass.
  - Strength: Covers the join between verified identity, configured allowlist and admission without a hosted provider call.
  - Tradeoff: The test needs to stub Astro's server-env module and route dependencies.
  - Confidence: HIGH — the current tests cover both sides of the route wiring in isolation.
  - Blind spot: The local test would leave production configuration and cookie handling to the hosted smoke and existing browser coverage.
- **Decision**: FIXED (adapted) — instead of stubbing `astro:env/server`, the identity ↔ allowlist join moved into the env-free handler: it takes `admins: AdminIds` and calls `isAdmin(user.id, admins)`; the route only passes `parseAdminIds(ADMIN_USER_IDS)`. New tests: a configured allowlist without the user → 503 at env 0 before any RPC and `p_bypass_pause: false` otherwise; case-insensitive match on a lettered uuid.

### F3 — Older request fixtures obscure which validation a test exercises

- **Severity**: ⚠️ WARNING
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Plan Adherence
- **Location**: tests/cloud-create-job-schema.test.ts:17
- **Detail**: Four existing format tests at lines 17–33 omit `pathId`, so the required-field error independently satisfies each `.success === false` assertion. An isolated schema check confirmed that adding `pathId: "bread"` leaves only the intended extension or MIME issues. The anonymous browser probe in `tests/e2e/seed.spec.ts:111` also uses the old body. It still checks the 401 because auth runs first, but its body fails the admission schema. Separately, Stryker mutant 37 survived at `src/lib/services/cloud-create-job.handler.ts:149`. The current tests miss whether a path error still gets the reload copy when a format error is also present. The schema check confirmed that `fileExtension: "gif"` and `pathId: "Bread"` produce both issues.
- **Fix**: Add `pathId: "bread"` to the four format fixtures and the anonymous browser probe. Add a mixed-error handler case that asserts the reload message when a malformed path accompanies a malformed extension.
- **Decision**: FIXED — the four schema fixtures and `tests/e2e/seed.spec.ts` anonymous probe carry `pathId: "bread"`; new handler case: bad path + bad extension → reload message.

### F4 — A normal path switch produces a false configuration warning

- **Severity**: ⚠️ OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Safety & Quality
- **Location**: src/lib/services/photo-job.service.ts:160
- **Detail**: The database returns `no_path` both when the active path is absent and when the requested path differs from a valid active path. Now that the Worker's request includes a path ID, an expected stale-page mismatch reaches this branch. The console and Sentry messages claim no enabled active path exists. The 503 maintenance response matches the plan.
- **Fix**: Make `no_path` telemetry describe the unavailable requested path without asserting a missing active path.
- **Decision**: FIXED — the `no_path` warning names the requested path and states both possible causes; test pins it.

### F5 — The browser replaces the API's reload instruction with a format error

- **Severity**: ⚠️ OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Safety & Quality
- **Location**: src/lib/services/cloud-upload.client.ts:48
- **Detail**: The server returns the planned 400 `invalid_body` response with the reload instruction. The browser reads only the error code and uses the JPG/PNG message at `src/lib/enhance-strings.ts:251`. A user with an already-open pre-deploy tab sees format advice for a valid photo. The Phase 2 contract covers the HTTP response and passes.
- **Fix**: Recognize the known reload response in the client error mapping and keep the existing format copy for other `invalid_body` responses. An already-loaded legacy bundle will still display its existing copy until reload.
- **Decision**: FIXED — `STRINGS.uploadErrors.stalePage`; the client shows it for an `invalid_body` carrying that exact message, keeps the format copy otherwise; a parity test pins server and client text.

## Review Notes

- **Bookkeeping in diff**: context/changes/gpt-image-26-sunburst-delivery/change.md, context/changes/gpt-image-26-sunburst-delivery/plan.md
- The base is the parent of the Phase 2 Progress commit. It includes the Phase 1 seed-test follow-up at `83b6f07`. The only local change at review start adds the Phase 2 Progress SHAs to `plan.md`. The review selected 37 of 41 lesson entries by stage tag.
- The plan omits `scripts/f01-smoke.ts` and `scripts/spikes/d1-live-submit.ts` from its file list. Both are existing callers that need the new fields. They explicitly pass Bread and `bypassPause: false`. Their live smoke runs were outside the Phase 2 gate.
- The handler forwards the verified user's ID, the validated path and the server-derived bypass flag. The migration grants RPC execution to `service_role` alone. Its advisory lock covers active-path matching, count and budget checks, and insertion. The bypass skips the DB pause only. A positive env cap, a missing settings row and all DB cap and budget checks retain their effect.
- **2.1** `npm run test:unit` passed (exit 0). Vitest reported `Test Files 35 passed (35)` and `Tests 600 passed (600)`.
- **2.2** `npm run typecheck` passed (exit 0). `tsc --noEmit` emitted no TypeScript diagnostics.
- **2.3** `npm run lint` passed (exit 0). ESLint reported `0 errors, 102 warnings`.
- **2.4** The acceptance script returned `2.4 pending`. The owner confirmation remains pending.
- **Mutation check**: Risk #2 maps to the route and handler identity boundary. Risk #3 maps to the handler's env ceiling and the service's guarded RPC arguments. Stryker ran with the repo's Vitest runner and a temporary report configuration, scoped to `src/pages/api/enhance/cloud/create-job.ts`, `src/lib/services/cloud-create-job.handler.ts`, `src/lib/services/photo-job.schema.ts` and `src/lib/services/photo-job.service.ts`. Exit 0. Of 302 instrumented mutants, 197 were killed, 41 survived, 25 had no coverage and 39 were ignored. The route and mixed-validation gaps are recorded in F2 and F3. The other surviving or uncovered mutants affect the already-guarded null-user check or code outside the Phase 2 behavior under review, including existing retention branches and generic response text.
- Saved for later review at the owner's request. Triaged 2026-12-05: the owner chose to fix all five as recommended.
