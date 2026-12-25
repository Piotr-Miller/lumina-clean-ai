# Admins can test a Cloud AI path the public does not use — Implementation Plan

## Overview

Add an **admin test path**: one owner setting in `/admin/cloud` that names a Cloud AI path a maintainer can submit to while the public keeps the active path. A maintainer is a uuid in `ADMIN_USER_IDS`.

- **Purpose.** Test MAXIM on production without pausing Cloud for everyone, and without activating MAXIM for users before Replicate signs a DPA.
- **What the admin sees.** The enhance page as if the test path were active.
- **Admission.** The database admits a job on the test path only from a maintainer.
- **Caps.** Test jobs count toward every cap, like any other job.

## Current State Analysis

- **One active path for everyone.**
  - `admit_cloud_job` (`supabase/migrations/20261205120000_sunburst_path_and_pilot_bypass.sql:75-204`) selects `where is_active and enabled`. It returns `no_path` unless `p_path_id` matches that row (`:135-138`).
  - `p_bypass_pause` acts only on the DB pause (`:126-133`).
  - Counts and budgets use `v_path` for the path level (`:143-184`), and the insert snapshots `v_path.id` and `v_path.est_cost_usd` (`:196-197`).
  - Origin `product`: AGENTS.md § Cloud AI cost protection.
- **The provider follows the job, not the active path.** `/start` resolves the provider through `jobs.path_id → cloud_paths.provider` (`supabase/functions/enhance/start-core.ts:273-293`). Nothing in `supabase/functions/enhance/` checks `enabled` or `is_active`. A job admitted on `maxim` therefore runs on MAXIM with no Edge change. (Origin `code`; the plan relies on it, and the Phase 5 smoke verifies it.)
- **The page knows only the active path.**
  - `src/pages/index.astro:45-55` reads it with `readActiveCloudPath` (`src/lib/services/cloud-path.service.ts:18-49`) and passes it to the island as `activeCloudPath`.
  - The same value drives the landing copy (`:71`) and the chroma gate (`:60-63`).
  - The page never computes whether the user is an admin.
  - The island keys every mode on `activeCloudPath.provider` (`src/lib/cloud-path-mode.ts:20-27`): consent, EXIF-free redraw, MAXIM PNG and gamma, watchdog.
- **Who is an admin.** `parseAdminIds` / `isAdmin` (`src/lib/admin-access.ts:25,40`) read the server secret `ADMIN_USER_IDS` (`astro.config.mjs:160`).
  - The create-job core already decides admin from the session only (`src/lib/services/cloud-create-job.handler.ts:138`) and sends `bypassPause: isAdmin` (`:202`).
  - The Worker's env-0 early 503 is skipped for an admin (`:165-168`).
- **Settings writes.**
  - `PUT /api/admin/cloud-settings` validates a strict body (`src/lib/services/cloud-admin.handler.ts:74-81`).
  - It writes `cloud_settings` with one filtered UPDATE on `revision` (`:227-266`).
  - `service_role` has SELECT and UPDATE on both policy tables, and RLS is on with no policies (`20261127120000_cloud_paths_and_db_caps.sql:113-121`).
- **Paths.**
  - `cloud_paths` rows are never deleted: `service_role` has no DELETE.
  - `maxim` is seeded disabled and inactive at $0.0200, 3/day and 30/month (`20261222120000_maxim_path.sql`).
- **E2E.** The E2E server runs **without** `ADMIN_USER_IDS` (`tests/e2e/admin-panel-hidden-from-non-admin.spec.ts:13`), so the storage-state user is a non-admin by construction. An admin flow cannot be driven in E2E without new infrastructure. The non-admin side can.
- **Docs.** These name the bypass contract, the "skips only the pause" rule, or the admission arguments, and must be checked when the contract changes:
  - `AGENTS.md` § Cloud AI cost protection.
  - `context/foundation/production-config.md`.
  - `context/foundation/cloud-live-smoke.md`, whose MAXIM smoke procedure today runs pause → activate `maxim` → restore.

### Carried from predecessor

none — no Predecessor line

## Definitions

| Term                      | Decided meaning                                                                                                                                                                                                                                                                                                     | Origin                                                       | On degenerate data                                                                                                                                                                                                                                                  | Verified by |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- |
| Admin test path           | `cloud_settings.admin_test_path_id`, nullable, a foreign key to `cloud_paths(id)`. Null means none.                                                                                                                                                                                                                 | user (2026-12-23)                                            | Null: admins behave exactly as today. An unknown id is refused by the FK and the panel answers 400. Set to the active path: no difference for anyone.                                                                                                               | 1.1, 3.1    |
| Admitted on the test path | `admit_cloud_job` with `p_allow_test_path = true` (sent only for a maintainer) **and** `p_path_id` equal to a non-null `admin_test_path_id` admits on that row, **whatever its `enabled` or `is_active`**. Every other call resolves the active path exactly as today.                                              | user ("may be disabled", 2026-12-23)                         | A maintainer sending the active path's id is admitted on the active path. A non-maintainer sending the test path's id gets `no_path`. A maintainer sending an id that is neither gets `no_path`. The test path changed between page load and submit gets `no_path`. | 1.1, 4.1    |
| Counted like any job      | A test job is inserted with the test path's `path_id` and estimate, and counts toward the global caps and budgets and the test path's own caps and budgets, under the same lock and predicate.                                                                                                                      | user ("liczą się wszędzie", 2026-12-23)                      | The test path's caps used up: `daily_cap` / `monthly_cap` for the maintainer. Global caps used up by test jobs: the public gets 429 too, which is accepted. The test path's caps null: only the global level applies.                                               | 1.1         |
| What a maintainer sees    | With a test path set, the island gets the test path (id and provider), so its mode follows that provider, plus a visible notice naming it. Landing copy keeps following the public active path; the chroma gate follows the shown path, whose result it acts on (Lead decision 2026-12-24, impl review 575dca9 F1). | user (mechanism, 2026-12-23); notice and landing split: plan | Test path set but its read fails: fall back to the public active path, log it, and show no notice. A non-maintainer never gets the test path.                                                                                                                       | 2.1, 4.1    |

## Desired End State

- **Panel.** The owner picks an admin test path, or none, in the global settings form of `/admin/cloud`. The form explains that the path may stay disabled, that only admins reach it, and that its jobs count toward every cap.
- **Maintainer with a test path set.** They see the enhance page in that path's mode, with a notice "Admin test path: <id>". Their submission is admitted on that path, and the Edge Function runs its provider.
- **Everyone else.** They see and reach only the active path. A forged `pathId` naming the test path gets `cloud_paused`.
- **Docs.** AGENTS.md and the foundation docs describe the new argument and the procedure. The MAXIM smoke no longer needs a pause.

### Key Discoveries:

- **Adding an argument.** `admit_cloud_job` must keep exactly one overload. 20261205120000 dropped the 7-argument version for this reason (`:33-45`). The new argument defaults to `false`, so the deployed Worker's 8-key call resolves to the new function and is never unlocked. That makes migration-before-deploy safe.
- **The two flags.** The bypass flag and the new flag stay separate parameters. `p_bypass_pause` keeps meaning exactly "skip the DB pause", which `tests/jobs.rls.test.ts:1526-1708` pins.
- **Settings update.** It uses PostgREST `.update(...)` with a strict zod body, so the new column only needs adding to the schema, the select list (`SETTINGS_COLUMNS`, `cloud-admin.handler.ts:102`) and the types (`src/types.ts:216,296`).

## What We're NOT Doing

- No per-user or per-request path picker, and no role system.
- No exclusion of test jobs from the global caps.
- No change to `enabled` / `is_active` semantics for the public, or to `update_cloud_path`.
- No `/privacy` change. The test path is for maintainers testing with their own or licensed photos. This operating rule is recorded in the docs (Phase 5), not enforced in code.
- No admin-side E2E spec, because the E2E server has no `ADMIN_USER_IDS`. The admin side is covered by integration tests, unit tests and the hosted smoke.
- No change to `read_cloud_usage` or the counted-job predicate.
- No Edge Function change.

## Implementation Approach

The database is the gate: the test-path resolution sits **inside** `admit_cloud_job`, under its existing advisory lock, before the counts (lessons: "An admission gate … must be ONE guarded write"). JavaScript only decides who is a maintainer (from the session) and what the page shows. It never pre-checks admission.

The phases run in this order:

1. Database
2. Create-job and page
3. Panel
4. E2E for the public side
5. Docs and hosted rollout

## Critical Implementation Details

- **State sequencing (Phase 1).** Inside `admit_cloud_job`, resolve the path in this order:
  1. When `p_allow_test_path is true` and `v_settings.admin_test_path_id is not null` and `p_path_id = v_settings.admin_test_path_id`, select that row with no `enabled` or `is_active` filter.
  2. Otherwise, run the existing active-path branch unchanged.

  Use `is true`, never `not … is false`: a null flag must not unlock anything, which mirrors the reasoning at `:127-129`.

- **Rollout order (Phase 5).**
  1. `db push` first. The default `false` keeps the deployed Worker unchanged.
  2. Merge and deploy next.
  3. Only then may the owner set the field.

  A Worker reverted after the field is set still sends 8 keys and is never unlocked.

## Phase 1: The database admits a maintainer's job on the admin test path, and nobody else's

### Overview

A new column, a replaced admission function with one extra defaulted argument, and integration tests.

### Changes Required:

#### 1. Migration

**File**: `supabase/migrations/20261223120000_admin_test_path.sql`

**Intent**: Store the owner's choice, and let admission honour it for maintainers only.

**Contract**:

- **New column**: `alter table public.cloud_settings add column admin_test_path_id text references public.cloud_paths (id) on delete set null`, nullable with no default. The existing grants already cover it, and RLS is unchanged.
- **Replace `admit_cloud_job`**:
  - `drop function public.admit_cloud_job(uuid, uuid, text, double precision, double precision, text, integer, boolean)`;
  - `create function` with the same eight arguments plus `p_allow_test_path boolean default false`;
  - the resolution described under Critical Implementation Details, with everything else byte-for-byte as in `20261205120000` (checks, lock, windows, predicate, insert);
  - the same revoke/grant trio for the 9-argument signature.
- **Header**: explains why the argument is separate from `p_bypass_pause`, and why the default makes migration-before-deploy safe.

#### 2. Integration tests

**File**: `tests/jobs.rls.test.ts`

**Intent**: Pin the decided meaning on degenerate data.

**Contract**: New cases next to the Sunburst bypass block (`:1526-1708`):

- A maintainer is admitted on a disabled test path, and the row carries the test path's `path_id` and estimate.
- A non-maintainer (flag false) sending the test path id gets `no_path`.
- A maintainer sending an id that is neither the test path nor the active path gets `no_path`.
- A null `admin_test_path_id` gives `no_path` for a non-active id.
- A maintainer sending the active id is admitted on the active path.
- The test path's daily cap is enforced.
- Test jobs count toward the global daily cap, so the next public job gets `daily_cap`.
- An unknown id in `admin_test_path_id` is rejected by the FK.
- An 8-key call (no new argument) resolves and is never unlocked.

### Success Criteria:

#### Automated Verification:

- The migration applies on a fresh local stack: `npx supabase db reset` — not run: writes (local database). Run instead as `npx supabase migration up --local` on the existing local stack, never `db reset`, which would wipe local accounts (owner decision 2026-12-24, through the Lead); the CI `integration` job still applies every migration to a fresh stack
- Integration tests pass: `npx vitest run tests/jobs.rls.test.ts` — not run: needs Phase 1 output (and the local stack)
- Type checking passes: `npm run typecheck` — at planning: exit 0 (a fresh worktree needs `npx astro sync` first; without it, exit 2 on the missing `astro:*` modules)
- The formatting check passes on the touched files: `npx prettier --check tests/jobs.rls.test.ts` — at planning: exit 0

#### Manual Verification:

- The owner reads the migration header and agrees it states what the new argument unlocks and what it does not — surface: supabase/migrations/20261223120000_admin_test_path.sql

**Implementation Note**: `/rune-implement` drives this phase.

---

## Phase 2: A maintainer's page and submission follow the test path; everyone else's do not

### Overview

The create-job core sends the new flag. The page resolves which path to show from the session. The island names the test path when it shows one.

### Changes Required:

#### 1. Create-job

**Files**:

- `src/lib/services/cloud-create-job.handler.ts`, `src/lib/services/photo-job.service.ts` — send `allowTestPath: isAdmin` alongside `bypassPause: isAdmin`, mapped to `p_allow_test_path` in the RPC call.
- `tests/cloud-create-job.handler.test.ts`, `tests/photo-job.service.test.ts` — pin that a maintainer sends `true` and a non-maintainer or anonymous caller sends `false`, and that every rejection still maps as today.

**Intent**: Only the session decides who may reach the test path.

**Contract**: The `createPhotoJob` command gains `allowTestPath: boolean`. Nothing else in the response mapping changes.

#### 2. Page path resolution

**Files**:

- `src/lib/services/cloud-path.service.ts` — add `readCloudPathForPage(admin, { isAdmin })` returning `{ shown: ActiveCloudPath | null; publicPath: ActiveCloudPath | null; isAdminTest: boolean }`.
  - **Non-admin**: `shown = publicPath = readActiveCloudPath(...)`.
  - **Admin**: also read `cloud_settings.admin_test_path_id` and that path's `id, provider`. Use it as `shown` with `isAdminTest = true`.
  - **Admin, failed test-path read**: logged with its consequence. `shown` falls back to the public path and `isAdminTest = false`.
- `src/pages/index.astro` — compute `isAdmin` from the session user and `parseAdminIds(ADMIN_USER_IDS)`, and call the new function.
  - `activeCloudPath={shown}`, plus a new prop `cloudPathIsAdminTest`.
  - The landing copy keeps using `publicPath`. The chroma gate uses `shown` through `chromaPostpassApplies`, because it acts on the shown path's result (Lead decision 2026-12-24, impl review 575dca9 F1).
- `tests/cloud-path.service.test.ts` — the cases:
  - a non-admin with a test path set still gets the active path;
  - an admin with none set gets the active path;
  - an admin with a disabled test path gets it;
  - an admin whose test-path read fails falls back, logs, and gets `isAdminTest` false.

**Intent**: A maintainer sees the mode of the path they will be admitted on, and the public is untouched.

**Contract**: `readActiveCloudPath` keeps its signature and behaviour, because other callers and tests use it. Every DB call keeps the 1.5 s timeout.

#### 3. The notice

**Files**:

- `src/components/enhance/EnhanceWorkspace.tsx` — accept `cloudPathIsAdminTest?: boolean`. When it is true and the Cloud engine is selected, show a visible line built from `STRINGS`, naming the path id.
- `src/lib/enhance-strings.ts` — add that line, e.g. "Admin test path: maxim. Only admins see this; jobs count toward every cap."

**Intent**: The owner can never mistake test mode for what the public sees.

**Contract**: No change for a non-admin, since the prop is absent or false.

### Success Criteria:

#### Automated Verification:

- Unit tests pass: `npx vitest run tests/cloud-create-job.handler.test.ts tests/photo-job.service.test.ts tests/cloud-path.service.test.ts` — at planning: exit 0 (on master; the new cases come with Phase 2)
- Unit suite passes: `npm run test:unit` — at planning: exit 0
- Type checking passes: `npm run typecheck` — at planning: exit 0
- Lint passes: `npm run lint` — not run: needs Phase 2 output

#### Manual Verification:

- The owner reads the notice wording and agrees it is unmistakable — surface: src/lib/enhance-strings.ts

**Implementation Note**: `/rune-implement` drives this phase.

---

## Phase 3: The owner sets or clears the admin test path in `/admin/cloud`

### Overview

The global settings form gains the field, validated and audited like the others.

### Changes Required:

#### 1. Schema, read and write

**Files**:

- `src/lib/services/cloud-admin.handler.ts`:
  - `updateCloudSettingsSchema` gains `admin_test_path_id: pathId.nullable()`, using the same regex as `updateCloudPathSchema`;
  - `SETTINGS_COLUMNS` gains the column;
  - a foreign-key violation (`23503`) on the settings update answers 400 `unknown_path` with "There is no Cloud AI path with that id.", not 500.
- `src/types.ts` — `CloudSettingsAdmin` and `UpdateCloudSettingsRequest` gain `admin_test_path_id: string | null`.
- `tests/cloud-admin.handler.test.ts` — pin:
  - the schema accepts null and a valid id, and refuses a malformed one;
  - an FK error maps to 400;
  - the strict body still refuses unknown keys.

**Intent**: The setting has the same validation, revision check and `updated_by` audit as every other policy field.

**Contract**: The route paths do not change.

#### 2. Panel UI

**File**: `src/components/admin/CloudAdminPanel.tsx`

**Intent**: A select in the global settings form, "Admin test path", with "None" plus every path by label and id. Its help text says:

- the path may stay disabled for the public;
- only admins see and reach it;
- its jobs count toward every cap;
- for maintainers' own or licensed photos only.

**Contract**: It saves through the existing settings PUT with the displayed revision. A path shown as disabled is still selectable.

### Success Criteria:

#### Automated Verification:

- Admin handler tests pass: `npx vitest run tests/cloud-admin.handler.test.ts` — at planning: exit 0 (on master; the new cases come with Phase 3)
- Unit suite passes: `npm run test:unit` — at planning: exit 0
- Type checking passes: `npm run typecheck` — at planning: exit 0
- Lint passes: `npm run lint` — not run: needs Phase 3 output

#### Manual Verification:

- The owner opens `/admin/cloud` locally as an admin, sets and clears the test path, and reads the help text — surface: src/components/admin/CloudAdminPanel.tsx

**Implementation Note**: `/rune-implement` drives this phase.

---

## Phase 4: A non-admin never sees or reaches the admin test path

### Overview

E2E phase, driven by `/rune-e2e`. The risk: with a test path set, a signed-in non-admin is shown, or can submit to, a path the public must not use. Phases 1–2 build the feature.

### Changes Required:

#### 1. Spec

**File**: `tests/e2e/admin-test-path-hidden-from-public.spec.ts`

**Intent**: With `admin_test_path_id = 'maxim'` set through the service-role client, while `maxim` stays disabled:

- the storage-state non-admin loads `/` and sees the active path's mode, with no admin notice;
- a create-job request with `pathId: "maxim"` sent from the page's session answers 503 `cloud_paused`;
- no job row is created for that user.

Teardown restores the setting to its snapshot.

**Contract**:

- Runs in its own project after the cloud chain, or in `chromium` if it never submits a job that is admitted.
- Calls `assertDispatchInert` in `test.beforeAll` (`tests/e2e/helpers/dispatch-preflight.ts`; change `cloud-e2e-teardown-guards` merged first, PR #420), as `tests/e2e/RULES.md` requires of a spec that submits a Cloud job.
- Restores `cloud_settings` with a revision-checked update as the first step of `runTeardown` (`tests/e2e/helpers/teardown.ts`), so the restore is bounded by the step timeout and every teardown error is reported; the other steps (job cleanup) follow it.
- Needs exclusive use of the local stack while it holds the setting, like the path-switching specs (`tests/e2e/RULES.md`).

#### 2. Playwright project

**File**: `playwright.config.ts`

**Intent**: Place the spec so it never overlaps a spec that reads `cloud_settings`.

**Contract**: A dependency entry like `cloud-maxim`'s.

### Success Criteria:

#### Automated Verification:

- The spec passes on the local stack: `npx playwright test tests/e2e/admin-test-path-hidden-from-public.spec.ts` — not run: needs Phase 2 output (and the local stack)
- The E2E suite passes: `npm run test:e2e` — not run: writes (local stack)

#### Manual Verification:

- The owner reads the spec's staged-break evidence: with the page resolution deliberately inverted, the spec fails on the mode or the notice — surface: tests/e2e/admin-test-path-hidden-from-public.spec.ts

**Implementation Note**: `/rune-e2e` drives this phase. `/rune-implement` hands it off.

---

## Phase 5: Docs, and the hosted rollout

### Overview

Bring every pointer in line with the new contract, then roll out under the owner's approval and prove it on production with one licensed photo.

### Changes Required:

#### 1. Docs

**Files**:

- `AGENTS.md` — the Cloud AI cost protection paragraph:
  - the 9th argument;
  - the admin test path and its maintainer-only admission;
  - that `p_bypass_pause` still skips only the pause;
  - the operating rule of own or licensed photos;
  - a new line in the paragraph's drift log.
- `context/foundation/production-config.md` — the bypass and admission description.
- `context/foundation/cloud-live-smoke.md` — the MAXIM smoke becomes: set the test path to `maxim`, submit as the owner, clear it. No pause is needed.
- `idea-notes.md` — one line under the admin panel bullet.

**Intent**: No document keeps describing the 8-argument contract or the pause-based smoke (lessons: "Writing a fact into its canonical home leaves every pointer to it stale").

**Contract**: First grep for `p_bypass_pause`, `skips only the pause` and `passes both pauses` outside `context/archive/`. Every hit is updated or justified in the commit body.

#### 2. Rollout record

**File**: `context/changes/cloud-admin-test-path/evaluations/rollout.md`

**Intent**: Record each rollout step with its time, and the smoke result.

**Contract**: The steps, in order:

1. `db push --dry-run`, then `db push`, both owner-approved.
2. The merge, with CI and deploy green.
3. The owner sets the test path to `maxim`.
4. One licensed photo (`test-photos/licensed/01`–`07` or `21`) is submitted as the owner, with its job id, path, cost and result.
5. A signed-out or non-admin browser shows Sunburst.
6. The setting is cleared.

### Success Criteria:

#### Automated Verification:

- Docs format: `npx prettier --check AGENTS.md context/foundation/production-config.md context/foundation/cloud-live-smoke.md idea-notes.md` — at planning: exit 0
- No stale pointer remains: `git grep -n "p_bypass_pause" -- ':!context/archive' ':!supabase/migrations'` lists only code that still uses it — not run: needs Phase 5 output
- (paid) Hosted smoke, one MAXIM job of about $0.02 from the owner's session with the test path set, while a non-admin still sees Sunburst: `the procedure in context/foundation/cloud-live-smoke.md` — artifact: `context/changes/cloud-admin-test-path/evaluations/rollout.md` — not run: paid

#### Manual Verification:

- The owner confirms the smoke record and that the test path was cleared afterwards — surface: context/changes/cloud-admin-test-path/evaluations/rollout.md

**Implementation Note**: `/rune-implement` drives this phase. `db push`, the merge and the paid smoke each need the owner's explicit approval.

---

## Testing Strategy

### Unit Tests:

- Create-job flag mapping: maintainer, non-maintainer, anonymous.
- Page resolution: non-admin, admin with no test path, admin with a disabled test path, admin with a failed read.
- Settings schema and FK mapping.

### Integration Tests:

- `admit_cloud_job` on every row of the Definitions table, against the local database.

### E2E Tests:

- Phase 4: the public side, with a non-admin and a test path set.

### Manual Testing Steps:

1. Locally, as an admin, set the test path to `maxim`. The page shows MAXIM mode and the notice, and a non-admin window shows the active path.
2. Clear it. The admin sees the active path again.

## Performance Considerations

An admin page load adds two small reads (the settings column and one path row), under the existing 1.5 s timeout. A non-admin load is unchanged.

## Migration Notes

- The column is nullable with no backfill.
- The function swap is atomic in one migration.
- Rollback is a follow-up migration restoring the 8-argument function. The column can stay, because it is unused without the argument.

## References

- Admission today: `supabase/migrations/20261205120000_sunburst_path_and_pilot_bypass.sql:73-209`
- Settings write: `src/lib/services/cloud-admin.handler.ts:227-266`
- Provider by job path: `supabase/functions/enhance/start-core.ts:273-293`
- MAXIM path seed and DPA decision: `supabase/migrations/20261222120000_maxim_path.sql`, `context/changes/maxim-cloud-path/plan.md` Phase 9

## Addenda

Lead decision 2026-12-24 (the owner asked the Lead to run this change; the owner may overturn), recording what the implementation added beyond Changes Required (impl review 575dca9 F5). None widens a security or cost boundary.

- `/admin/cloud` shows an amber "Admins are on the test path … Clear it when the test is done" banner, and `pathStateLabel` names each path's enabled/active state in the select (Phase 3, `src/components/admin/CloudAdminPanel.tsx`).
- `context/foundation/production-config.md` corrects the MAXIM rollout status from "Not applied yet" to "Applied 2026-12-23" (`maxim-cloud-path` `evaluations/rollout.md:19`), and `context/foundation/test-plan.md` corrects the spec count (Phase 5 docs).
- The E2E spec sends an admitted control request with the active path's id, so its 503 can only come from the path resolution; the control job is deleted in teardown (Phase 4).
- `tests/e2e/RULES.md` lists the new spec among the `assertDispatchInert` callers; two operator scripts pass `allowTestPath: false`, which the new required `CreatePhotoJobCommand` field forces.
- The chroma gate moved into `chromaPostpassApplies` (`cloud-path.service.ts`) and follows the shown path (F1; see Definitions).

## Progress

> Convention: `- [ ]` pending, `- [x]` done, `- [-]` not applicable (` — n/a: <reason>` required). Append ` — <commit sha>` when a step lands. A Manual row takes ` — accepted at <full sha>` when a human confirms it. Do not rename step titles. See `references/progress-format.md`.

### Phase 1: The database admits a maintainer's job on the admin test path, and nobody else's

#### Automated

- [x] 1.1 The migration applies on a fresh local stack — 20d571e
- [x] 1.2 Integration tests pass — 20d571e
- [x] 1.3 Type checking passes — 20d571e
- [x] 1.4 The formatting check passes on the touched files — 20d571e

#### Manual

- [x] 1.5 The owner reads the migration header and agrees it states what the new argument unlocks and what it does not — accepted at 7c7ff8616d8762a77ff2150a6a72ba3bd559c1e8

### Phase 2: A maintainer's page and submission follow the test path; everyone else's do not

#### Automated

- [x] 2.1 Unit tests pass — b6a1d91
- [x] 2.2 Unit suite passes — b6a1d91
- [x] 2.3 Type checking passes — b6a1d91
- [x] 2.4 Lint passes — b6a1d91

#### Manual

- [x] 2.5 The owner reads the notice wording and agrees it is unmistakable — accepted at 7c7ff8616d8762a77ff2150a6a72ba3bd559c1e8

### Phase 3: The owner sets or clears the admin test path in /admin/cloud

#### Automated

- [x] 3.1 Admin handler tests pass — 8e1a437
- [x] 3.2 Unit suite passes — 8e1a437
- [x] 3.3 Type checking passes — 8e1a437
- [x] 3.4 Lint passes — 8e1a437

#### Manual

- [x] 3.5 The owner opens /admin/cloud locally as an admin, sets and clears the test path, and reads the help text — accepted at 7c7ff8616d8762a77ff2150a6a72ba3bd559c1e8

### Phase 4: A non-admin never sees or reaches the admin test path

#### Automated

- [x] 4.1 The spec passes on the local stack — e506520
- [x] 4.2 The E2E suite passes — e506520

#### Manual

- [x] 4.3 The owner reads the spec's staged-break evidence — accepted at 7c7ff8616d8762a77ff2150a6a72ba3bd559c1e8

### Phase 5: Docs, and the hosted rollout

#### Automated

- [x] 5.1 Docs format — dbc5038
- [x] 5.2 No stale pointer remains — dbc5038
- [x] 5.3 (paid) Hosted smoke, one MAXIM job from the owner's session with the test path set, while a non-admin still sees Sunburst — 7c7ff86

#### Manual

- [x] 5.4 The owner confirms the smoke record and that the test path was cleared afterwards — accepted at 7c7ff8616d8762a77ff2150a6a72ba3bd559c1e8
