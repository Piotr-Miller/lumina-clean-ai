<!-- IMPL-REVIEW-REPORT -->

# Implementation Review: Cloud AI Caps in the Database + Owner Admin Panel (Bread only)

- **Plan**: context/changes/cloud-ai-paths-admin/plan.md
- **Scope**: Phase 4 (phases 1–5)
- **Session**: fresh
- **Base**: d4b5ed677f9241e31b0200c97b8a8799cf4beb40 (Progress, Phase 3 review fixes)
- **Head**: e488b1f83f01527b0283b29b6d3367191d2942c5
- **Worktree**: included(context/changes/cloud-ai-paths-admin/plan.md)
- **Checks ran at**: e488b1f83f01527b0283b29b6d3367191d2942c5
- **Manual acceptance**: 1 of 1 confirmed
- **Date**: 2026-12-03
- **Verdict**: APPROVED
- **Findings**: 0 critical, 1 warning, 1 observation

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

### F1 — The spec can accept a 404 after a redirect

- **Severity**: ⚠️ WARNING
- **Impact**: 🏃 LOW — quick decision, clear and narrowly scoped fix
- **Dimension**: Safety & Quality
- **Location**: tests/e2e/admin-panel-hidden-from-non-admin.spec.ts:33
- **Detail**: Playwright follows redirects in `page.goto()` and returns the final response. A redirect to a page that returns the same 404 body satisfies all three assertions even though the request to `/admin/cloud` returned a redirect. The plan requires the 404 at `/admin/cloud`.
- **Fix**: Check that the navigation response has no redirect predecessor and returns 404. Keep the panel-heading assertion and drop the exact plain-text body assertion, which pins response wording outside the browser contract.
- **Decision**: FIXED — assert a direct 404 in the shared browser helper; siblings: tests/e2e/anon-dashboard-redirects-to-signin.spec.ts n/a (already checks the original response with redirect following disabled), tests/cloud-admin.handler.test.ts n/a (asserts the handler response directly); reopened: 4.2

### F2 — The anonymous check depends on the signed-in check passing

- **Severity**: 🔎 OBSERVATION
- **Impact**: 🏃 LOW — quick decision, clear and narrowly scoped fix
- **Dimension**: Plan Adherence
- **Location**: tests/e2e/admin-panel-hidden-from-non-admin.spec.ts:42
- **Detail**: One test checks protected dashboard access and signed-in denial before it creates the anonymous browser context. A failure in either earlier assertion suppresses the anonymous result. The plan names the suite's `test.use` with empty storage for anonymous access.
- **Fix**: Keep one spec and run the two identities as independently reported cases, with scoped empty storage for the anonymous case and the dashboard session assertion in the signed-in case.
- **Decision**: FIXED — give each browser identity a separate case; siblings: tests/e2e/anon-dashboard-redirects-to-signin.spec.ts n/a (intentionally tests the same visitor as they transition from signed out to signed in); reopened: none (F1 reopened the shared criterion)

## Review Notes

- **Bookkeeping in diff**: context/changes/cloud-ai-paths-admin/plan.md.
- **Lessons**: 36 of 40 entries were tagged for implementation review. The phase adds a test only. The production-build runtime and the distinction between an HTTP status and the behavior it establishes are relevant.
- **4.1** — `npx playwright test tests/e2e/admin-panel-hidden-from-non-admin.spec.ts` exited 0 on the local Supabase stack and a production build served by Wrangler. Playwright reported `2 passed (29.1s)`, including the auth setup and the original combined browser case.
- **4.2** — The acceptance script returned `current` against `e488b1f83f01527b0283b29b6d3367191d2942c5`. The phase commit records a staged break of both guards (200 in place of 404) and a passing run after restoration.
- **Mutation testing** — The phase changes a browser spec for admin page access. The foundation risk map's access risk covers the Cloud create-job API before storage and model work. This diff changes neither that API behavior nor other mapped risk code.

## Triage verification

- `npx playwright test tests/e2e/admin-panel-hidden-from-non-admin.spec.ts` exited 0 after the fixes. Playwright reported `3 passed (52.1s)`, covering auth setup, signed-in non-admin denial, and anonymous denial.
- A loopback HTTP fixture confirmed that a 302 followed by the same 404 body satisfies the original checks. Checking the navigation's redirect predecessor distinguishes that case from a direct 404.
- `npm run typecheck` exited 0. Prettier confirmed formatting for the changed files.
- The acceptance script marked 4.2 stale because the spec changed. Triage reopened the row for owner acceptance of the revised spec.
