# Cloud AI Caps in the Database + Owner Admin Panel (Bread only) — Implementation Plan

## Overview

Move Cloud AI admission policy from one env-held global daily job count into the database. The new model adds caps per path and per UTC calendar month, in job counts and in estimated USD, all enforced inside the atomic `admit_cloud_job`. A single-owner admin panel edits those caps. Every job gets a **path id**. Today the only path is `bread`, so this change keeps Bread as the production path and adds the dimensions that a second path (GPT-Image-2.6 Sunburst) and its caps will need.

This is the first of a sequence, as the frame recommended (`frame.md` § What Changes for /rune-plan). The provider seam and the GPT delivery are registered as follow-up changes in Phase 5 and are not built here.

## Current State Analysis

- **One gate, one dimension.** `public.admit_cloud_job` (`supabase/migrations/20260828120000_atomic_cloud_daily_cap.sql:58-117`) takes `pg_advisory_xact_lock(20260828140191)`, counts today's billable rows across all users and inserts when `count < p_cap`. It returns `boolean`. Billable means `status <> 'failed' or replicate_prediction_id is not null` (`:98-99`). Origin `product` (FR-014, PRD), made atomic by S-16.
- **Policy lives in env.** `CLOUD_DAILY_CAP` (`astro.config.mjs:132-139`, default 50, `int`, `0..2^31-1`) is read in `src/pages/api/enhance/cloud/create-job.ts:2,30`. `cap === 0` answers 503 `cloud_paused` before any DB work (`src/lib/services/cloud-create-job.handler.ts:111-113`). The migration header records keeping the value out of the DB as a deliberate decision (`:35-36`). **This change reverses that decision, and the owner approved the reversal in this planning session.**
- **Non-authoritative JS fast path.** `countCloudJobsToday` + `isOverDailyCap` (`src/lib/services/photo-job.service.ts`) duplicate the SQL predicate in JS (`cloud-create-job.handler.ts:148`). A comment there requires the two copies to stay identical. They also appear in `scripts/spikes/d1-retention-check.ts:33,152-154`.
- **Prod state.** Cloud is paused: `CLOUD_DAILY_CAP=0` since 2026-10-28 (`context/foundation/production-config.md:55`). CI deploys the Worker and the Edge Function on merge but **not migrations**. Migrations are applied by hand with `npx supabase db push --linked` (`roadmap.md:296`, `production-config.md:128`).
- **No admin identity.** Only the service-role factory exists (`src/lib/supabase-admin.ts:29`). The middleware protects `/dashboard` only (`src/middleware.ts:7`). The PRD defers the admin role to v2 (`context/foundation/prd.md:173`, `:183`). The roadmap parks "Admin role + Admin UI" (`context/foundation/roadmap.md:416`).
- **A lesson's rule conflicts with the owner's decision.** `context/foundation/lessons.md:240` (rule "An admission gate … must be ONE guarded write") says: "Keep the **limit value** in application config — the database owns atomicity, not policy". In this session the owner chose DB-held caps with env kept as an emergency override. Every other part of that rule still binds this plan: one function, the xact lock, failing closed, and a negative control. Phase 5 drafts an amendment to the lesson through `/rune-lesson`, which writes nothing until the owner approves it.
- **Client error mapping.** `src/lib/enhance-strings.ts:252-253` and `src/components/hooks/useCloudJob.ts` map `daily_cap_reached` and `cloud_paused`.
- **Tests.** `tests/jobs.rls.test.ts:535-790` covers `admit_cloud_job` (cap, kill-switch, fail-closed, billable predicate, grants). `:821-960` holds the concurrency oracle, calibrated against a lock-less negative control (`:800-812`). `tests/cloud-create-job.handler.test.ts` covers the route core with a stub admin client.

### Carried from predecessor

none — no Predecessor line

## Definitions

| Term           | Decided meaning                                                                                                                                          | Origin                                | On degenerate data                                                                                                                                                                       | Verified by        |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------ |
| path           | One Cloud AI pipeline, identified by a text id (`bread`). Migrations seed paths.                                                                         | user                                  | Legacy jobs belong to `bread`.                                                                                                                                                           | 1.2                |
| active path    | The enabled path used by create-job. The owner can activate another enabled path. The current active path stays enabled, including when Cloud is paused. | user, review triage F6                | A missing eligible active path returns `no_path` → 503 `cloud_paused`. The unique index and enabled check enforce the invariant. With Bread alone, use the pause flag to stop admission. | 1.2, 2.1, 3.4, 3.8 |
| global cap     | A limit across all paths. Global daily and monthly job caps are required. Global money caps are optional.                                                | user                                  | A global job cap of 0 rejects every new job at that level.                                                                                                                               | 1.2                |
| per-path cap   | An optional limit over one path's jobs.                                                                                                                  | user                                  | Null leaves that level unrestricted. A job cap of 0 admits no jobs on the path.                                                                                                          | 1.2                |
| daily          | The UTC calendar day containing the database admission timestamp captured after acquiring the lock.                                                      | product (FR-014), review triage F8    | An admission timestamp of 00:00:00 UTC opens the next day, including for a request that began before midnight.                                                                           | 1.2                |
| monthly        | The UTC calendar month containing that same timestamp.                                                                                                   | user, review triage F8                | An admission at 2026-12-01 00:00 UTC counts for December, even when November is full.                                                                                                    | 1.2                |
| counted job    | An extant job row with `status <> 'failed' or replicate_prediction_id is not null`. A queued or processing job reserves its slot and estimate.           | product (S-05/S-16), review triage F7 | A failed row without a recorded prediction id releases its reservation. An auth-user deletion cascades to its jobs and reduces recorded usage.                                           | 1.2, 3.4           |
| estimated cost | The path's USD estimate snapshotted onto `jobs.est_cost_usd` at admission. Totals describe estimates for counted jobs.                                   | user, review triage F7                | Estimate edits affect future jobs. Legacy rows use the seeded Bread estimate. A provider outcome without a recorded id can be excluded under the counted-job rule.                       | 1.2, 3.4           |
| money cap      | Admit only when current estimated usage plus the new estimate is at most the budget.                                                                     | user                                  | An empty window starts at 0. Equality is allowed, including an estimate of 0 against a budget of 0. A null budget leaves that level unrestricted.                                        | 1.2                |
| paused         | DB pause or env `CLOUD_DAILY_CAP=0`; either yields 503 `cloud_paused`. A missing singleton also fails closed with that response.                         | user, review triage F2                | Env 0 overrides an unpaused DB. The panel shows which control is in force.                                                                                                               | 1.2, 2.1, 2.6, 3.7 |
| env ceiling    | An explicitly configured positive `CLOUD_DAILY_CAP` bounds the global daily job cap. An unset env uses the DB cap.                                       | review triage F4                      | DB 100 with env 3 → effective 3. DB 100 with env unset → effective 100. The panel shows the configured value, effective value and source.                                                | 1.2, 2.1, 3.7      |
| admin          | A signed-in user whose auth uuid is in server secret `ADMIN_USER_IDS` (comma-separated).                                                                 | user                                  | An unset or empty allowlist gives everyone 404 at admin routes. Ignore malformed entries with a warning and match uuids case-insensitively.                                              | 3.1, 3.9, 4.1      |

## Desired End State

- `public.cloud_settings` (singleton) and `public.cloud_paths` hold every cap, budget, estimate, the active path and the pause flag. RLS is on. The migration grants `service_role` explicit access and denies anon/authenticated access.
- `public.jobs` has `path_id` (FK, default `bread`) and `est_cost_usd`.
- `admit_cloud_job(p_job_id, p_user_id, p_source_path, p_gamma, p_strength, p_path_id, p_env_cap)` returns a **text** reason: `admitted`, `paused`, `no_path`, `daily_cap`, `monthly_cap`, `daily_budget` or `monthly_budget`. It evaluates every level under the same transaction-scoped advisory lock and inserts only on `admitted`.
- create-job maps the reasons to the API responses. A new `monthly_cap_reached` code carries its own copy, because "try again tomorrow" is wrong for a monthly limit. The JS fast path is gone.
- `/admin/cloud` is visible only to an `ADMIN_USER_IDS` user; everyone else gets 404. It shows today's and this month's counted jobs and estimated USD, globally and per path. The owner edits caps, budgets, estimates and the DB pause, and manages path availability and activation within the active-path invariant. Edits go through admin API routes that re-check the admin identity.
- Production stays paused after rollout: env `CLOUD_DAILY_CAP=0` is untouched, and the seed sets `paused = true`.
- Live docs no longer say the cap value lives only in env. The PRD/roadmap admin deferral carries a dated reversal note. The provider seam and the GPT delivery are registered as follow-up changes.

### Key Discoveries:

- A return type cannot change under `create or replace`, so the migration must `drop function` the boolean version before creating the text one (`20260828120000_atomic_cloud_daily_cap.sql:58-117`).
- The deploy pipeline does not apply migrations, and the old Worker calls the old signature. Env `CLOUD_DAILY_CAP=0` protects create-job during the signature change (`cloud-create-job.handler.ts:113-119`). The admin panel requires the migration before deploy.
- `createPhotoJob` mints the signed URL before admitting, and a declined admission "costs nothing" (`photo-job.service.ts` doc comment). The JS fast path therefore saves almost nothing, and keeping it would mean duplicating four-level logic in JS.
- Test harness pattern: `tests/jobs.rls.test.ts` `admit()` helper and the 8-way fan-out (`:835-960`).

## What We're NOT Doing

- **No provider seam and no GPT-Image-2.6 path.** These are follow-up changes registered in Phase 5. That includes a provider-neutral "reached the provider" marker for the billable predicate, which GPT needs because it has no Replicate id.
- **Estimated usage of retained jobs.** Money caps apply to the existing counted-job population. A failed job with no recorded id can release its reservation after an ambiguous provider outcome, and deleting an account removes its job rows from usage. Provider billing reconciliation and accounting that survives row deletion are out of scope.
- **No user-facing path picker.** The admin chooses the active path. Who chooses (user per job or admin) stays open for the GPT change.
- **No path creation from the panel.** A new path arrives with its own migration and code.
- **No role system and no DB admin table.** One env allowlist.
- **No audit history table.** `cloud_settings` and `cloud_paths` carry `updated_at` and `updated_by` only.
- **No per-user caps or entitlements** (still parked, `roadmap.md` Per-user rate limiting).
- **No E2E test of the owner editing caps.** The admin uuid is minted at `auth.setup` time, after the e2e server's env is fixed. The edit → admission property is covered by integration checks 1.2 and 3.4 and by owner acceptance 3.6.
- **No change to the Edge Function** (`supabase/functions/enhance/`).
- **Not unpausing Cloud.** Production stays paused.

## Implementation Approach

Commit the database migration and Worker cutover together in Phase 1. The RPC enforces every limit inside one guarded write, and the same phase configures the isolated test stacks. Phase 2 verifies the Worker contract from that revision. Then add the owner panel, the browser access check and the documentation and rollout notes.

## Critical Implementation Details

- **Rollout order.** Confirm the live Worker explicitly has `CLOUD_DAILY_CAP=0`. Apply the migration to `luminaclean-prod` before merging the change so the new admin page has its schema and RPCs on first deploy. Keep env 0 throughout deployment and rollback. Restore the former boolean RPC before reverting to the old Worker and confirm both are compatible before any future unpause.
- **Order of checks in `admit_cloud_job`.** Invalid or non-positive `p_env_cap` returns `paused` before the lock. Then take the lock and capture one database `clock_timestamp()`. Read `cloud_settings` and return `paused` for missing settings or a DB pause. Resolve the eligible active path or return `no_path`. Check daily job counts → monthly job counts → daily USD budgets → monthly USD budgets, evaluating global then path at each level. Return the first rejection. When the daily USD budget and monthly job count both fail, return `monthly_cap`.
- **Windows and arithmetic.** Derive half-open UTC day and month intervals from the captured timestamp. Use that same value for the inserted job's `created_at`. Count with `>=` rejection and sum snapshotted costs in `numeric`, treating an empty sum as zero. Admit when estimated usage plus the new estimate equals the budget.
- **Path edits.** One service-role path-update RPC takes the same transaction-scoped lock as admission. Validate the final state before writing anything. When activating a different enabled path, clear the former flag in one statement and set the target in a second statement within the same transaction. An active path always stays enabled. With Bread alone, use the DB pause to stop admissions. Keep both the partial unique index and a check requiring every active row to be enabled.

## Phase 1: Cap model and path dimension in the database

### Overview

Land the policy tables, job columns, new multi-level admission RPC and every Worker caller in one verified commit. Update the isolated test fixtures and re-measure the concurrency negative control.

### Changes Required:

#### 1. Migration

**File**: `supabase/migrations/20261127120000_cloud_paths_and_db_caps.sql`

**Intent**: Create the policy tables, give jobs a path and a cost snapshot, and replace the admission function with one that enforces every level under the existing lock. The header must state the reversal of the "cap value stays in env" decision and why: per-path, monthly and money caps cannot be expressed as one env integer.

**Contract**:

- `public.cloud_settings`: `id boolean primary key default true check (id)`, `global_daily_cap integer not null check (>= 0)`, `global_monthly_cap integer not null check (>= 0)`, `global_daily_budget_usd numeric(12,4) null check (>= 0)`, `global_monthly_budget_usd numeric(12,4) null check (>= 0)`, `paused boolean not null default true`, `updated_at`, `updated_by uuid null`. Seed one row: daily 3, monthly 90, budgets null, `paused = true`.
- `public.cloud_paths`: `id text primary key check (id ~ '^[a-z0-9-]{1,32}$')`, `label text not null`, `enabled boolean not null`, `is_active boolean not null default false`, `daily_cap`, `monthly_cap` (integer null, `>= 0`), `daily_budget_usd`, `monthly_budget_usd` (numeric(12,4) null, `>= 0`), `est_cost_usd numeric(10,4) not null check (>= 0)`, `updated_at`, `updated_by`. Partial unique index on `(is_active) where is_active` and `check (not is_active or enabled)`. Seed `bread`: enabled, active, estimate `0.0011` (just above the highest observed per-run cost, $0.00106, `roadmap.md` Monetization), all caps null.
- Both tables: `enable row level security`, no policies, `revoke all … from anon, authenticated` (lesson "Revoke Supabase's blanket grants…"), explicitly grant `SELECT, UPDATE` on both tables to `service_role`, `set_updated_at` trigger.
- `public.jobs`: `path_id text not null default 'bread' references public.cloud_paths(id)`, `est_cost_usd numeric(10,4) not null default 0.0011`. Legacy rows take the defaults.
- `drop function public.admit_cloud_job(uuid, uuid, text, double precision, double precision, integer)`, then create `public.admit_cloud_job(p_job_id uuid, p_user_id uuid, p_source_path text, p_gamma double precision, p_strength double precision, p_path_id text, p_env_cap integer) returns text`. `p_path_id` null selects the active enabled path. A non-null id must match that same eligible path. Reject null, negative or zero `p_env_cap` with `paused`. Compute the effective global daily cap with `least(settings.global_daily_cap, p_env_cap)`; the Worker uses the int4 maximum when no override is configured. Keep the existing lock key, `security invoker`, `volatile` and `search_path = ''`.
- `public.update_cloud_path(p_path_id text, p_admin uuid, p_enabled boolean, p_activate boolean, p_daily_cap integer, p_monthly_cap integer, p_daily_budget_usd numeric, p_monthly_budget_usd numeric, p_est_cost_usd numeric) returns text`: apply the complete path form and record the actor on affected rows. `p_activate=false` leaves the active designation as it was. Require an enabled final state for an activation or a currently active path. Return `updated`, `unknown_path`, `disabled_path` or `active_path_must_stay_enabled`. Rejections leave the row values, flags and audit fields intact.
- `public.read_cloud_usage() returns jsonb`: capture one database as-of timestamp and return UTC day and month counts and `numeric` sums for all configured paths and globally. Use the same half-open windows and counted-job predicate as admission. Include zero totals for empty paths. Aggregate in SQL and return USD sums as decimal strings, so the Data API row limit and JavaScript floating-point arithmetic do not affect the displayed totals.
- For each RPC, explicitly revoke execute from `PUBLIC`, `anon` and `authenticated` and grant it to `service_role`. Use invoker rights and an empty search path.

#### 2. Integration tests

**File**: `tests/jobs.rls.test.ts`

**Intent**: Port the existing `admit_cloud_job` tests to the new signature and the text reasons. Add one test per level and per decided definition, from a known policy baseline. In `beforeEach`, give existing positive-path tests an active, enabled Bread path and unpaused settings with ample count caps and null budgets. Limit tests override only their relevant values and restore the seed after the suite. Run missing-settings and temporary-path cases with privileged fixtures on the ephemeral test database and restore those rows after each case. Use the existing baseline-delta approach for shared job usage. Point both concurrency oracles at the new function.

**Contract**: named cases, at minimum:

- global daily count at cap → `daily_cap`;
- an unset env normalizes to the int4 maximum and allows a DB cap above 50; an explicitly configured positive env ceiling below the DB cap wins;
- env 0 → `paused`, with no row inserted;
- DB `paused` → `paused`;
- missing settings row with an enabled, active Bread path and a positive env cap → `paused`, with no row inserted;
- no active path or an explicit id that does not match the eligible active path → `no_path`; the database constraint rejects an active-but-disabled row;
- per-path cap null → not enforced;
- per-path cap 0 → `daily_cap`;
- monthly cap reached by rows dated earlier in the same UTC month → `monthly_cap`;
- fixture timestamps just before and at the UTC day and month boundary fall into different windows; verify the insertion uses a post-lock timestamp by holding the lock in a separate local transaction and comparing the resulting `created_at` to a database timestamp captured before releasing it;
- money: an empty window starts at zero; estimated usage + estimate exactly equal to the budget → `admitted`, one cent over → `daily_budget` (and the monthly twin); daily money and monthly count both exhausted → `monthly_cap`;
- an estimate edit after admission leaves the snapshotted `est_cost_usd` unchanged;
- a failed job with no recorded prediction id releases the slot and estimate, and a failed job with a recorded id still counts;
- anon and authenticated cannot execute any of the three RPCs or read either table;
- after a fresh local reset, `service_role` can read and update both policy tables and execute all three RPCs;
- the 8-way fan-out at the last money slot admits exactly one.

#### 3. Service and handler

**Files**:

- `src/lib/services/photo-job.service.ts`, `src/types.ts` — `createPhotoJob` passes `p_path_id: null` and `p_env_cap`, and returns either the job or `{ rejected: <reason> }`. A non-string or unknown reason throws (fail closed, matching today's non-boolean guard). Remove `countCloudJobsToday` and `isOverDailyCap`. `CreatePhotoJobCommand.cap` becomes `envCap` (still required).
- `src/lib/services/cloud-create-job.handler.ts` — accept the raw optional env cap. Keep the env-0 early 503 and the sweep. Pass `envCap: input.envCap ?? 2147483647` to the service. Map `paused` and `no_path` → 503 `cloud_paused`; `daily_cap` and `daily_budget` → 429 `daily_cap_reached` (unchanged body); `monthly_cap` and `monthly_budget` → 429 `monthly_cap_reached` with the message "The monthly Cloud AI limit has been reached. Please use the Local engine until next month." State in a comment that the function is the only gate.
- `src/pages/api/enhance/cloud/create-job.ts`, `astro.config.mjs` — make the env field optional with no default, preserving the integer range. Pass its optional value to the handler. Document unset, zero, and positive semantics.
- `scripts/spikes/d1-retention-check.ts` — replace use of the removed count helper with a baseline-delta read of `read_cloud_usage`.
- `scripts/f01-smoke.ts`, `scripts/spikes/d1-live-submit.ts` — pass `envCap`, narrow the rejection union before reading job fields, and print the rejection reason so the operator knows which policy to check. Run these scripts only against appropriately configured stacks under their existing operational rules.

**Intent**: One enforcement point. No JS copy of the predicate that can drift.

**Contract**: API error codes `cloud_paused` (503), `daily_cap_reached` (429, body byte-identical to today), and the new `monthly_cap_reached` (429).

#### 4. Client copy

**Files**: `src/lib/enhance-strings.ts`, `src/components/hooks/useCloudJob.ts` — add `monthly_cap_reached` next to `daily_cap_reached`, with Local-engine guidance and no "tomorrow".

#### 5. Worker and browser fixture verification

**Files**:

- `tests/cloud-create-job.handler.test.ts` — every reason → status + code. Env 0 short-circuits with zero RPC calls. An unknown reason → 500. Pin the unset and positive override cases at the env normalization boundary.
- `tests/photo-job.service.test.ts`, `tests/cloud-upload.client.test.ts` — follow the new contract.
- `tests/jobs.rls.test.ts` — update all invocations and the route-layer fan-out. A service-role edit that lowers the daily cap to current usage makes the next route call return 429.
- `.github/workflows/ci.yml`, `tests/README.md` — in the E2E job, after the ephemeral local reset and before starting Playwright, update the local singleton to unpaused with daily and monthly caps of 1,000,000 and null budgets. Use the pinned CLI's `supabase db query --local` and verify the fixture update. Document the same setup for the isolated local stubbed E2E stack. Keep the provider call disabled and the migration's default policy paused. Run the existing full Playwright suite on that fixture.

### Success Criteria:

#### Automated Verification:

- Migrations apply on the local stack: `npx supabase db reset` — not run: writes
- Integration suite passes, including the new admission tests, and existing browser flows pass: `npm test` and `npm run test:e2e` with the respective isolated local policy fixtures — not run: needs the Phase 1 output and local stubbed stack
- Type checking passes: `npm run typecheck` — at planning: exit 0
- Formatting passes: `npm run format:check` — at planning: exit 0

#### Manual Verification:

- Re-measure the concurrency oracle against a lock-less build of the new function (the lock line removed, nothing else changed). Record the detection rate next to the assertion, as `tests/jobs.rls.test.ts:800-812` does — surface: tests/jobs.rls.test.ts
- The owner reads the migration header and confirms it states the reversal of the env-only decision correctly — surface: supabase/migrations/20261127120000_cloud_paths_and_db_caps.sql

**Implementation Note**: Manual checks are acceptance. `/rune-implement` commits the migration and Worker changes together once the automated verification and concurrency negative-control evidence are in place, then asks about manual acceptance.

---

## Phase 2: Worker admission on the new gate

### Overview

Verify the Worker contract on the atomic Phase 1 cutover revision and confirm the monthly limit, daily limit and maintenance copy in the built app.

### Changes Required:

Run the checks against the Phase 1 revision. Worker changes and callable scripts land together with the migration in Phase 1.

### Success Criteria:

#### Automated Verification:

- Unit tests pass: `npm run test:unit` — at planning: exit 0 (the new reason-mapping tests do not exist yet)
- Type checking passes: `npm run typecheck` — at planning: exit 0
- Linting passes: `npm run lint` — at planning: exit 0
- Integration suite passes: `npm test -- tests/jobs.rls.test.ts` — not run: needs Phase 1 output and the local Supabase stack
- The removed helpers are gone: `! grep -rn "countCloudJobsToday\|isOverDailyCap" src scripts tests` — at planning: exit 1 — expected until the Phase 1 cutover

#### Manual Verification:

- With the isolated local stack on a production build served by `npm run test:e2e:serve`, set a DB monthly cap of 0 and verify the monthly message. Restore that cap and set a daily job cap of 0 to verify the daily message. Restore caps and enable DB pause to verify the maintenance message. Leave the env override unset and the provider disabled — surface: src/lib/enhance-strings.ts, src/components/hooks/useCloudJob.ts, src/lib/services/cloud-create-job.handler.ts, src/pages/api/enhance/cloud/create-job.ts, supabase/migrations/20261127120000_cloud_paths_and_db_caps.sql

---

## Phase 3: Owner admin panel

### Overview

Admin identity from env, a 404 guard, the panel page and its write routes.

### Changes Required:

#### 1. Admin identity

**Files**:

- `src/lib/admin-access.ts` — pure and env-free (lesson "Server-only service-role clients live in their own module"): `parseAdminIds(raw)` and `isAdmin(userId, ids)`. It accepts only uuids, compares case-insensitively and reports malformed entries.
- `src/middleware.ts` — for `/admin` and `/api/admin` paths, a non-admin (anonymous included) gets a 404 response. `ADMIN_USER_IDS` set but parsing to zero ids logs a warning naming the consequence ("no admin; panel unreachable") (lesson "A best-effort integration that degrades silently…").
- `astro.config.mjs` — `ADMIN_USER_IDS: envField.string({ context: "server", access: "secret", optional: true })`.

#### 2. Admin API

**Files**:

- `src/lib/services/cloud-admin.handler.ts` — env-free core: read settings and paths, call `read_cloud_usage` for today's and this month's totals, and combine them with the resolved raw env override and effective daily cap. Propagate read errors so a failed usage query visibly differs from zero usage.
- `src/pages/api/admin/cloud-settings.ts`, `src/pages/api/admin/cloud-paths.ts` — thin wrappers: `prerender = false`, `PUT`.

**Intent**: Validated writes that re-check admin on every request. Middleware is not the only gate.

**Contract**: every route checks `isAdmin` itself and returns 404 if not. It requires `Content-Type: application/json`, else 415 `unsupported_media_type` (a cross-site form post cannot send that). Bodies are validated with zod: integer caps in `0..1_000_000`, null allowed only where the Definitions allow it, budgets and estimates as non-negative decimals with at most 4 places and an upper bound of 10 000 USD. Errors use the `{ error: { code, message } }` envelope. `updated_by` is the session user id, never a body field. The settings PUT updates its singleton in one statement. The path PUT accepts the path id, enabled state, activation intent, caps, budgets and estimate, and forwards the full edit to `update_cloud_path`. Map expected RPC rejections to readable 400 errors with stable snake_case codes. Treat an absent global settings row as a configuration fault.

**Phase 3 review F2**: `supabase/migrations/20261203113101_cloud_policy_revisions.sql` adds a per-row revision to both policy tables and replaces the path RPC with a revision-checked signature. Both PUTs require the revision displayed by the form and return 409 `stale_policy` when it has changed. Apply this migration alongside the Phase 1 migration before deploying the Worker.

#### 3. Panel page

**Files**:

- `src/pages/admin/cloud.astro` — SSR shell; loads state through the handler core.
- `src/components/admin/CloudAdminPanel.tsx` — React island with a form per section: global, then one per path. It shows counted usage beside each limit and identifies the USD totals as estimates. Each null cap label describes that level. Show the configured env ceiling and whether it is limiting the effective global daily cap, or show the env pause banner when the value is zero. Keep the active path's disable control unavailable and explain how to pause admissions. Uses `cn()` and the existing `button.tsx`.

#### 4. Tests

**Files**: `tests/admin-access.test.ts`, `tests/cloud-admin.handler.test.ts`, `tests/jobs.rls.test.ts` — verify that handler writes change admission and record the session uuid. Race a competing activation and disable using a temporary local path, and prove that a rejected path edit leaves caps, estimate and audit fields intact. Check usage against admission for empty and populated windows, including 1,001 fixture rows and exact decimal totals. Verify missing usage reports an error.

### Success Criteria:

#### Automated Verification:

- Unit tests pass, including admin-access and handler cases: `npm run test:unit` — at planning: exit 0 (the new tests do not exist yet)
- Type checking passes: `npm run typecheck` — at planning: exit 0
- Linting passes: `npm run lint` — at planning: exit 0
- Integration suite passes: `npm test -- tests/jobs.rls.test.ts` — not run: needs Phase 1–3 output and the local Supabase stack
- Production build contains the panel: `npm run build` — not run: writes (verify by content, per AGENTS.md: grep `dist/` for the panel's heading string)

#### Manual Verification:

- The owner, signed in with their uuid in `.dev.vars` `ADMIN_USER_IDS`, opens `/admin/cloud` under `wrangler dev`, sees usage, edits a global cap, a Bread budget and the estimate, reloads and sees the values kept — surface: src/pages/admin/cloud.astro, src/components/admin/CloudAdminPanel.tsx, src/pages/api/admin/cloud-settings.ts, src/pages/api/admin/cloud-paths.ts, src/lib/services/cloud-admin.handler.ts, supabase/migrations/20261127120000_cloud_paths_and_db_caps.sql, supabase/migrations/20261203113101_cloud_policy_revisions.sql
- With DB daily cap 100, confirm env unset uses 100, env 2 uses 2, and env 0 shows the env-pause banner — surface: astro.config.mjs, src/pages/admin/cloud.astro, src/components/admin/CloudAdminPanel.tsx, src/lib/services/cloud-admin.handler.ts
- The active path cannot be disabled, and the panel explains how to pause admissions — surface: src/components/admin/CloudAdminPanel.tsx, src/pages/api/admin/cloud-paths.ts, src/lib/services/cloud-admin.handler.ts, supabase/migrations/20261127120000_cloud_paths_and_db_caps.sql, supabase/migrations/20261203113101_cloud_policy_revisions.sql
- A signed-in non-admin and an anonymous visitor both get a 404 at `/admin/cloud` and both admin PUT routes — surface: src/middleware.ts, src/lib/admin-access.ts, src/pages/admin/cloud.astro, src/pages/api/admin/cloud-settings.ts, src/pages/api/admin/cloud-paths.ts

---

## Phase 4: A non-admin cannot reach the admin panel

### Overview

E2E phase, driven by `/rune-e2e`: the browser-level access risk that a signed-in non-admin can open the panel. Phase 3 builds the feature. The e2e server runs without `ADMIN_USER_IDS`, so the storage-state user is a non-admin.

### Changes Required:

**File**: `tests/e2e/admin-panel-hidden-from-non-admin.spec.ts` — a signed-in user (the storage-state user) and an anonymous user (`test.use` with empty storage) both land on a 404 at `/admin/cloud`, with no panel heading visible. Follow `tests/e2e/RULES.md` and `anon-dashboard-redirects-to-signin.spec.ts`.

### Success Criteria:

#### Automated Verification:

- The spec passes: `npx playwright test tests/e2e/admin-panel-hidden-from-non-admin.spec.ts` — not run: needs Phase 3 output and the local stack

#### Manual Verification:

- A staged deliberate break that disables both the middleware gate and the page's independent allowlist gate makes the same page spec fail against a disposable local build. Restore both guards and rerun the spec on the restored build — surface: tests/e2e/admin-panel-hidden-from-non-admin.spec.ts, src/middleware.ts, src/pages/admin/cloud.astro

**Implementation Note**: `/rune-e2e` drives this phase — one reviewed test, proven by a single-spec run and a staged deliberate break; `/rune-implement` hands it off.

---

## Phase 5: Correct the record, rollout notes, follow-ups

### Overview

Every live pointer to the old fact ("cap value lives in env, one global daily count, no admin") is corrected in the same commit (lesson "Writing a fact into its canonical home leaves every pointer to it stale"). The rollout steps and the follow-ups are recorded.

### Changes Required:

**Files** (the full pointer set, found by grepping `CLOUD_DAILY_CAP|admit_cloud_job|daily_cap_reached|countCloudJobsToday|Admin role|Admin UI` outside the archive; re-grep the old wording before finishing):

- `AGENTS.md` — the § Cloud AI cost protection paragraph: caps and policy in `cloud_settings` / `cloud_paths`, multi-level `admit_cloud_job`, explicit env 0 pause, configured positive ceiling, unset uses the DB cap, removal of the JS fast path, and `ADMIN_USER_IDS`.
- `idea-notes.md` — the cost-protection bullet. Add the admin panel under post-MVP features.
- `context/foundation/prd.md` — dated reversal notes at `:173` and `:183`: a single-owner admin panel shipped in v1. A role system stays deferred.
- `context/foundation/roadmap.md` — move "Admin role + Admin UI" (`:416`) to Resolved as "single-owner panel (this change)". Register two Parked follow-ups: (1) the provider seam, including the provider-neutral billable marker and the synchronous completion path that the 2 s pg_net trigger window requires (`frame.md` § Verification); (2) GPT-Image-2.6 Sunburst delivery as a second path, with its open decisions: who chooses the path, production parameters, altered-content risk and a GPT estimate.
- `context/foundation/production-config.md` — new rollout entry: the env-0 precondition, `supabase db push --linked` before merge, `wrangler secret put ADMIN_USER_IDS`, and the warning about migrations that change `admit_cloud_job` while Cloud is unpaused.
- `context/foundation/manual-setup-runbook.md`, `context/foundation/shape-notes.md`, `context/foundation/test-plan.md`, `context/foundation/github-issues.md`, `README.md`, `tests/README.md`, `.env.example` (add `ADMIN_USER_IDS=` and document `CLOUD_DAILY_CAP` with commented examples so copying the template leaves the cap unset) — every hit that restates the old model.
- `context/changes/local-engine-ceiling/change.md`, `context/changes/local-jev-gate/change.md`, `context/mvp-check-report.md`, `temp_steps.md` — check each hit. Correct only claims about the current model; leave historical statements that are dated and still true.
- `.claude/skills/gauntlet-loop/SKILL.md`, `.claude/skills/gauntlet-loop/references/guardrails.md`, `.claude/skills/gauntlet-loop/references/bars.md`, `.claude/skills/run-local-stack/SKILL.md` and their byte-identical `.agents/skills/` copies, `FEATURES.md` — the plan's own grep hits them: correct their current-model claims (the env cap as the only cost guard, `CLOUD_DAILY_CAP=50` in `.dev.vars`, admin UI deferred to v2). Leave the dated eval records in `references/eval-matrix.md` as history (owner decision 2026-12-03).
- `context/foundation/lessons.md` — only through `/rune-lesson`, after the owner approves: amend the rule at `:240` so the limit value may live in the database when the policy has more dimensions than one integer, keeping a fail-closed env override.

### Success Criteria:

#### Automated Verification:

- The project rules no longer say the cap value is env-only: `! grep -n "owns atomicity, not policy\|isOverDailyCap" AGENTS.md idea-notes.md` — at planning: exit 1 — expected until Phase 5 (`AGENTS.md:20` still says it). `roadmap.md:297` describes what S-16 changed in 2026-08 and stays as dated history.
- Formatting passes: `npm run format:check` — at planning: exit 0

#### Manual Verification:

- The owner reads the AGENTS.md paragraph and the production-config rollout entry — surface: AGENTS.md, context/foundation/production-config.md
- (owner, external) Confirm prod `CLOUD_DAILY_CAP=0`, run `npx supabase db push --linked` before merge, then set `ADMIN_USER_IDS` with `wrangler secret put` after the deploy, and open the live panel — surface: context/foundation/production-config.md, astro.config.mjs, src/pages/admin/cloud.astro, supabase/migrations/20261127120000_cloud_paths_and_db_caps.sql, supabase/migrations/20261203113101_cloud_policy_revisions.sql

---

## Testing Strategy

### Unit Tests:

- `admin-access`: an empty string, whitespace, uppercase, a malformed id, several ids.
- Reason → response mapping for all seven reasons plus an unknown one. Env 0 makes no RPC call.
- Admin handler: 404 for a non-admin, 415 for a non-JSON body, zod bounds, `updated_by` taken from the session.

### Integration Tests:

- Every level of `admit_cloud_job` against the definitions' degenerate cases: the UTC day and month boundaries, the money cap exactly at the budget, null versus 0 caps, the estimate snapshot, a pre-model failure, no active path.
- Concurrency oracle at the last count slot and the last money slot, with a re-measured negative control.
- Settings handler write → next route call rejected (3.4); path edit and activation races, and exact SQL usage totals including empty windows and more than 1,000 counted rows (3.4).

### E2E Tests:

- Phase 1: existing stubbed Cloud flows pass with a fresh E2E-only local policy fixture. Phase 4: a non-admin (signed-in and anonymous) cannot reach `/admin/cloud`.

### Manual Testing Steps:

1. Locally, as admin: set the Bread monthly cap to the current month's count and submit a Cloud job. Expect the monthly message.
2. Set the Bread daily budget just below spent + estimate and submit. Expect the daily message.
3. Unpause the DB with env `CLOUD_DAILY_CAP=0`: the panel shows the env-pause banner and a submission gets 503.

## Performance Considerations

Admission reads two policy tables and aggregates the relevant job windows inside the lock. The admin read returns SQL aggregates in one RPC using a single as-of timestamp. The existing partial index `jobs_billable_created_at_idx` serves the window scans at the current production scale.

## Migration Notes

Legacy rows get `path_id = 'bread'` and `est_cost_usd = 0.0011` from the column defaults. The seed leaves `paused = true`, so applying the migration alone can never unpause Cloud. For rollback, keep env 0 in force, re-create the boolean function from `20260828120000`, then revert the Worker. Keep the added tables and columns so committed job history remains available.

## References

- Frame: `context/changes/cloud-ai-paths-admin/frame.md`
- Atomic cap precedent: `supabase/migrations/20260828120000_atomic_cloud_daily_cap.sql`, archived change `atomic-cloud-daily-cap` (S-16)
- Route core pattern: `src/lib/services/cloud-create-job.handler.ts`
- GPT delivery decision: `context/archive/2026-11-21-gpt-image-26-wider/change.md` § Outcome

## Progress

> Convention: `- [ ]` pending, `- [x]` done, `- [-]` not applicable (` — n/a: <reason>` required). Append ` — <commit sha>` when a step lands. A Manual row takes ` — accepted at <full sha>` when a human confirms it. Do not rename step titles. See `references/progress-format.md`.

### Phase 1: Cap model and path dimension in the database

#### Automated

- [x] 1.1 Migrations apply on the local stack — f6347aa
- [x] 1.2 Integration suite passes, including the new admission tests — f6347aa
- [x] 1.3 Type checking passes — f6347aa
- [x] 1.4 Formatting passes — f6347aa

#### Manual

- [x] 1.5 Re-measure the concurrency oracle against a lock-less build of the new function — accepted at 653f9aa8509ad4651a7d0b3df824a908edba3187
- [x] 1.6 The owner reads the migration header and confirms it states the reversal correctly — accepted at 653f9aa8509ad4651a7d0b3df824a908edba3187

### Phase 2: Worker admission on the new gate

#### Automated

- [x] 2.1 Unit tests pass — aff728b
- [x] 2.2 Type checking passes — aff728b
- [x] 2.3 Linting passes — aff728b
- [x] 2.4 Integration suite passes — aff728b
- [x] 2.5 The removed helpers are gone — aff728b

#### Manual

- [x] 2.6 Monthly and paused messages shown in a local Cloud submission — accepted at 653f9aa8509ad4651a7d0b3df824a908edba3187

### Phase 3: Owner admin panel

#### Automated

- [x] 3.1 Unit tests pass, including admin-access and handler cases — 95e9b92
- [x] 3.2 Type checking passes — 95e9b92
- [x] 3.3 Linting passes — 95e9b92
- [x] 3.4 Integration suite passes — 95e9b92
- [x] 3.5 Production build contains the panel — 95e9b92

#### Manual

- [x] 3.6 The owner edits caps in the panel and the values persist — accepted at 653f9aa8509ad4651a7d0b3df824a908edba3187
- [x] 3.7 Env-pause and env-ceiling banners shown — accepted at 653f9aa8509ad4651a7d0b3df824a908edba3187
- [x] 3.8 Disabling the active path is refused with a readable message — accepted at 653f9aa8509ad4651a7d0b3df824a908edba3187
- [x] 3.9 Non-admin and anonymous get 404 on the page and the API — accepted at 653f9aa8509ad4651a7d0b3df824a908edba3187

### Phase 4: A non-admin cannot reach the admin panel

#### Automated

- [x] 4.1 The spec passes — e488b1f

#### Manual

- [x] 4.2 A staged deliberate break makes the spec fail — accepted at 653f9aa8509ad4651a7d0b3df824a908edba3187

### Phase 5: Correct the record, rollout notes, follow-ups

#### Automated

- [x] 5.1 No live doc claims the cap value is env-only — 6a3ff80
- [x] 5.2 Formatting passes — 6a3ff80

#### Manual

- [x] 5.3 The owner reads the AGENTS.md paragraph and the production-config rollout entry — accepted at 653f9aa8509ad4651a7d0b3df824a908edba3187
- [x] 5.4 (owner, external) Confirm env 0, db push before merge, set ADMIN_USER_IDS, open the live panel — accepted at 653f9aa8509ad4651a7d0b3df824a908edba3187
