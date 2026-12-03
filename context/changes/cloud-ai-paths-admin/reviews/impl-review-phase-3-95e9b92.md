<!-- IMPL-REVIEW-REPORT -->

# Implementation Review: Cloud AI Caps in the Database + Owner Admin Panel (Bread only)

- **Plan**: `context/changes/cloud-ai-paths-admin/plan.md`
- **Scope**: Phase 3 (phases 1–5)
- **Session**: fresh
- **Base**: aff728b64dfbffc5f9c10727a7ea59de2454ba72 (Progress, Phase 2 commit)
- **Head**: 95e9b92b7e87ecb85004808e9a186f276fb5f753
- **Worktree**: excluded
- **Checks ran at**: 95e9b92b7e87ecb85004808e9a186f276fb5f753
- **Manual acceptance**: 0 of 4 confirmed — pending: 3.6, 3.7, 3.8, 3.9
- **Date**: 2026-12-03
- **Verdict**: NEEDS ATTENTION
- **Findings**: 0 critical, 4 warnings, 3 observations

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

### F1 — Invalid input silently clears a path cap

- **Severity**: ⚠️ WARNING
- **Impact**: 🏃 LOW — quick decision. The fix is obvious and narrowly scoped.
- **Dimension**: Safety & Quality
- **Location**: `src/components/admin/CloudAdminPanel.tsx:45`, `src/lib/services/cloud-admin.handler.ts:87`
- **Detail**: The form converts nonblank cap text to a number before serializing it. A common entry such as `1,000` becomes `NaN`, then JSON serialization sends `null`. The path schema accepts null for either job cap and the database removes that cap. A local boundary probe confirmed that the serialized value is null and passes the path schema. The global caps already reject null.
- **Fix**: Validate nonblank cap text as a base-10 integer in the accepted range before serialization. Reserve null for blank optional fields and assert that invalid text leaves the saved cap intact.
- **Decision**: FIXED — validate cap text before building the PUT body. Siblings: both the daily and monthly controls on the global and per-path forms use the same validated parser. Reopened: none.

### F2 — Saving a cap from an older tab reverses a database pause

- **Severity**: ⚠️ WARNING
- **Impact**: 🔎 MEDIUM — real tradeoff. Consider the write contract and recovery flow.
- **Dimension**: Safety & Quality
- **Location**: `src/components/admin/CloudAdminPanel.tsx:168`, `src/lib/services/cloud-admin.handler.ts:231`
- **Detail**: The global form submits the original value of `paused` with every cap edit. The write checks the singleton id and applies the complete form regardless of its age. On the disposable database, saving a cap using an earlier unpaused snapshot changed `paused` from true to false. The env-zero override still blocks admission wherever it is enabled. Stale path forms also overwrite newer caps and budgets.
- **Fix**: Include the displayed policy revision in saves and reject a stale revision atomically. Prompt the owner to refresh and reapply the edit.
  - Strength: Protects the pause and other policy edits while preserving complete-form writes.
  - Tradeoff: Adds a revision check and conflict feedback. Path edits need the check inside the existing RPC transaction.
  - Confidence: HIGH — a live local handler probe confirmed the overwritten pause, and both forms submit complete snapshots.
  - Blind spot: The probe exercised the handler and database. Browser conflict handling remains to be verified.
- **Decision**: FIXED — require an expected revision on each form and return 409 on a stale write. Siblings: the global UPDATE compares the revision in its filter, and the path RPC checks it under the admission lock. Both policy tables advance revisions on every update, including clearing a previous active path. Reopened: none.

### F3 — Saving one form discards drafts in the other forms

- **Severity**: ⚠️ WARNING
- **Impact**: 🔎 MEDIUM — real tradeoff. The forms share a snapshot and own separate drafts.
- **Dimension**: Safety & Quality
- **Location**: `src/components/admin/CloudAdminPanel.tsx:503`
- **Detail**: Every successful save changes the shared key on the global form and every path form. React remounts all forms and replaces their local state with database values. Saving the global cap therefore erases an unsaved Bread budget or estimate. The submitted form remounts too, which clears its success message.
- **Fix**: Preserve independent drafts across refreshes and reconcile the saved form and authoritative path flags without remounting every form.
  - Strength: The owner retains unrelated edits and sees which save succeeded.
  - Tradeoff: The form needs to distinguish edited fields from policy values refreshed after a save.
  - Confidence: HIGH — both form keys depend on the same counter, and each form initializes its draft and status on mount.
  - Blind spot: The finding was verified by tracing component state. Owner browser acceptance remains pending.
- **Decision**: FIXED — each form owns its draft and keeps its save status while the panel refreshes the policy snapshot. Siblings: global and path forms both use stable component identity, and activation flags still reflect the latest server state. Reopened: none.

### F4 — Phase 4’s deliberate break leaves the page protected

- **Severity**: ⚠️ WARNING
- **Impact**: 🏃 LOW — quick decision. The fix is obvious and narrowly scoped.
- **Dimension**: Plan Adherence
- **Location**: `src/pages/admin/cloud.astro:13`, `context/changes/cloud-ai-paths-admin/plan.md:278`
- **Detail**: Phase 4 requires the browser spec to fail when the middleware gate is removed. Phase 3 added a second gate in the page, which independently returns the same 404 with no panel heading. The prescribed middleware-only break therefore leaves both planned assertions true.
- **Fix**: Keep both guards and update 4.2 to exercise the page’s end-to-end authorization with both gates disabled in the disposable test build.
- **Decision**: FIXED — Phase 4's plan now disables both gates for the local deliberate break and requires rerunning with both restored. Siblings: middleware and page guards are covered by the amended criterion. Reopened: none.

### F5 — A lost response can produce false save feedback

- **Severity**: 👁️ OBSERVATION
- **Impact**: 🏃 LOW — quick decision. The fix is obvious and narrowly scoped.
- **Dimension**: Safety & Quality
- **Location**: `src/components/admin/CloudAdminPanel.tsx:64`
- **Detail**: The shared PUT helper tells owners that the request never reached the server and nothing was saved when fetch rejects. A connection can drop after the database commits the request, leaving the owner uncertain about the current pause or limits.
- **Fix**: Report that the save could not be confirmed and direct the owner to reload and check the values before retrying.
- **Decision**: FIXED — report an unconfirmed save and ask the owner to reload. Siblings: both PUT forms use the same fetch helper. The server already has separate feedback for a confirmed write with failed read-back. Reopened: none.

### F6 — Delimiter-only admin configuration suppresses the warning

- **Severity**: 👁️ OBSERVATION
- **Impact**: 🏃 LOW — quick decision. The fix is obvious and narrowly scoped.
- **Dimension**: Plan Adherence
- **Location**: `src/lib/admin-access.ts:36`, `tests/admin-access.test.ts:22`
- **Detail**: The plan requires a warning when a configured allowlist yields zero UUIDs. A value such as `,,` is nonblank, but the parser drops every entry before deciding whether the secret was configured. All admin requests return 404 without the planned diagnostic. The unit test groups comma-only values with whitespace-only values.
- **Fix**: Derive the configured state from the trimmed raw secret and test the zero-UUID warning for delimiter-only input.
- **Decision**: FIXED — derive configuration from the trimmed raw value, with a delimiter-only regression case. Siblings: middleware, both route wrappers and the page use the same parser. Reopened: none.

### F7 — Tests miss a failed settings write that can appear successful

- **Severity**: 👁️ OBSERVATION
- **Impact**: 🏃 LOW — quick decision. The fix is obvious and narrowly scoped.
- **Dimension**: Safety & Quality
- **Location**: `src/lib/services/cloud-admin.handler.ts:246`, `tests/cloud-admin.handler.test.ts:309`
- **Detail**: The Phase 3 settings handler changes the policy behind risk #3 in `context/foundation/test-plan.md`. Stryker found no unit coverage for the settings-update error catch. An empty catch (mutant 42) would fall through to the successful state read and could answer 200 after failing to save the cap or pause. The tests cover the missing singleton and a failed read-back after saving, leaving this outcome untested.
- **Fix**: Assert that a failed settings update returns the readable 500 envelope and skips the success read-back.
- **Decision**: FIXED — assert a readable 500 and no success read-back when the settings write fails. Siblings: the path RPC suite already covers a database error. Reopened: none.

## Review Notes

- **Bookkeeping in diff**: `context/changes/cloud-ai-paths-admin/plan.md`, `context/changes/cloud-ai-paths-admin/change.md`.
- Local changes excluded from the code review were the Phase 3 commit suffixes in `plan.md`. The acceptance script evaluated the current plan and returned pending for all four Phase 3 Manual rows. Earlier acceptance states were 1.5 pending and 1.6 and 2.6 current.
- Read 36 of 40 lessons entries selected for implementation review.
- The middleware uses the resolved session identity. The page and both PUT routes enforce the allowlist before privileged database access. The handlers use the session UUID for audit fields. The path RPC validates before writing and keeps the existing admission lock. Shared DTOs and the sitemap exclusion support the planned feature.
- For the isolated integration run, a detached checkout used a unique local Supabase project id and ports. The check used the phase's migration and code. Its stack had no Edge runtime or provider credentials.
- Build output came from a detached checkout with Sentry release credentials unset. The SSR artifact contained `Cloud AI admin` and the compiled island contained `Save global limits`.
- Risk #3 mutation scope covered cap validation and settings/path writes in `cloud-admin.handler.ts:55–92`, `:225–253`, and `:264–297`. Stryker exited 0 with 34 killed, 15 survived, 4 uncovered and no timeouts or errors. The settings filter and returning projection mutants (30–32) survive the unit stub, which ignores those query arguments. The real integration test exercises the row update and checks the audit fields and the next admission result. The RPC and row-error branching mutants (34, 52–53, 65) retain server failure behavior for the existing result shapes or concern diagnostic detail. The other survivors concern log labels or error wording. Mutants 42–45 identify the failed-update coverage gap in F7.

## Automated Verification

| Row | Command                              | Result       | Output                                                                                      |
| --- | ------------------------------------ | ------------ | ------------------------------------------------------------------------------------------- |
| 3.1 | `npm run test:unit`                  | PASS, exit 0 | 35 files, 566 tests passed                                                                  |
| 3.2 | `npm run typecheck`                  | PASS, exit 0 | `tsc --noEmit` returned no diagnostics                                                      |
| 3.3 | `npm run lint`                       | PASS, exit 0 | 0 errors, 102 warnings                                                                      |
| 3.4 | `npm test -- tests/jobs.rls.test.ts` | PASS, exit 0 | 64 tests passed, including update-to-admission, path races and the 1,001-row decimal totals |
| 3.5 | `npm run build`                      | PASS, exit 0 | Server built in 34.50 seconds. Content checks found the heading and island in `dist/`.      |

## Triage verification (2026-12-03)

- All seven fixes were applied to the worktree. The review verdict above covers the original revision.
- Unit tests passed (579), as did type checking, lint (0 errors, 102 warnings), and a fresh production build with the changed island and SSR page verified by content.
- A disposable Supabase stack applied the revision migration and passed all 66 integration tests, including the stale global and path edits, the RPC grants, and both path races.
- A Chromium smoke on local Wrangler preserved a Bread draft across a global save and displayed both save confirmations. It rejected invalid cap text before the PUT, showed a 409 for a stale save, and reported an unconfirmed save after simulating a lost response to an already committed write.
- The scoped settings-write mutation rerun killed the empty error catch and the missing error code and message. A mutation that removes only the diagnostic log prefix survived.
- The acceptance script found no checked rows that needed reopening. Phase 3 owner acceptance and the Phase 4 deliberate-break run are pending.
