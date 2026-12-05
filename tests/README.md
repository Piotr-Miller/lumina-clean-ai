# tests/

Integration tests for the LuminaClean foundation. The suite hits a real
local Supabase instance (Postgres + Storage + GoTrue + PostgREST) — it does
**not** mock the Supabase client. The point is to lock in the privacy
guardrails (RLS on `public.jobs`, prefix-keyed RLS on `storage.objects`,
the on-success retention contract in `markJobSucceeded`, and the scheduled
retention-reaper backstop in `sweepAbandonedSourcesGlobally`) against a real
runtime, where a mock would silently miss the very behaviors being asserted.

## Prerequisites

- Docker Desktop running
- `npx supabase` available (already a devDependency)

## Running the tests

### 1. Start local Supabase

```bash
npx supabase start
```

First run pulls images (~1–2 minutes). Subsequent starts are seconds.

When it finishes, `npx supabase status` prints the local URLs and keys:

```
Project URL    http://127.0.0.1:54321
Publishable    sb_publishable_...   ← use this as SUPABASE_KEY
Secret         sb_secret_...        ← use this as SUPABASE_SERVICE_ROLE_KEY
```

(Newer Supabase CLI versions name them "Publishable" / "Secret"; they are
functionally the anon and service-role keys.)

### 2. Apply migrations

```bash
npx supabase db reset
```

This recreates the local database and applies every migration in
`supabase/migrations/`.

### 3. Export the three env vars

**bash / zsh:**

```bash
export SUPABASE_URL=http://127.0.0.1:54321
export SUPABASE_KEY=sb_publishable_...
export SUPABASE_SERVICE_ROLE_KEY=sb_secret_...
```

**PowerShell:**

```powershell
$env:SUPABASE_URL = "http://127.0.0.1:54321"
$env:SUPABASE_KEY = "sb_publishable_..."
$env:SUPABASE_SERVICE_ROLE_KEY = "sb_secret_..."
```

### 4. Run the suite

```bash
npm test
```

Use `npm run test:watch` during development.

Use a disposable local stack for integration tests. Before creating the
test client, the suite compares `SUPABASE_URL` with the local CLI's API URL
for this checkout. The scheme and port must match, and both endpoints must
be on loopback. The suite connects to the CLI-reported URL.

## What the suite covers

`jobs.rls.test.ts` asserts the privacy and lifecycle guardrails the F-01
foundation owns:

1. **Cross-user SELECT isolation** — user A cannot read user B's job rows.
2. **Anon INSERT denied** — anonymous JWT cannot insert into `public.jobs`.
3. **Anon Storage read denied** — anonymous JWT cannot download a real
   photo object.
4. **Signed URL is one-shot** — second PUT to the same token fails.
5. **`createPhotoJob` happy path** — admits the queued row through
   `admit_cloud_job` and returns a usable signed URL the test then uses to PUT
   a file.
6. **`markJobSucceeded` retention contract** — updates the row to
   `succeeded` AND deletes the source object in the same call.
7. **Retention reaper** (`sweepAbandonedSourcesGlobally`) — the scheduled
   ≤24h backstop: a stale `source.*` object is removed (status-agnostic, age-
   driven), a fresh one is left in place, and a stale non-terminal job flips to
   `failed('abandoned')` while a fresh in-flight job is spared (don't-reap-live).
8. **Guarded admission** (`admit_cloud_job`, FR-014) — every policy level the
   database holds in `cloud_settings` / `cloud_paths`: global and per-path job
   caps per UTC day and month, USD budgets (equality admits, one cent over
   rejects), the env override (`0`/null/negative → `paused`, a positive value is
   a ceiling), the DB pause, a missing settings row, no active path, the UTC day
   and month boundaries, the post-lock timestamp, the cost snapshot, and the
   counted-job predicate (a failure before the provider claim frees its slot and
   estimate; a claimed job, `provider_called_at` set, or a legacy row with a
   prediction id keeps counting). Plus
   the grant model: neither anon nor an authenticated user can EXECUTE
   `admit_cloud_job`, `update_cloud_path` or `read_cloud_usage`, or read either
   policy table; `service_role` can.
9. **FR-014 under concurrency** — separate claims. The **RPC-layer fan-outs are
   the atomicity oracles** (8 simultaneous `admit_cloud_job` calls at the last
   free count slot, and at the last money slot → exactly one winner each); the
   service- and route-layer fan-outs are composition tests. The oracles are
   labelled in-file with their measured detection rate against a lock-less build
   of the function — a concurrency test that has never been run against the
   broken case proves nothing about itself.

### Policy fixtures (the caps live in the database)

Since change `cloud-ai-paths-admin` the migration seeds the Cloud AI policy
**paused** (3 jobs a day, 90 a month). `jobs.rls.test.ts` therefore sets a known
baseline before **every** test — unpaused, Bread enabled and active, caps of
1,000,000, no money budgets — and restores the migration's seed after the file.
A limit test overrides only the values it needs, derived from a freshly measured
usage baseline, because the counts are global.

A few fixtures need more than `service_role` may do (deleting the settings row,
inserting a temporary path, holding the admission lock from a second
transaction). The suite runs those through the pinned CLI,
`npx supabase db query --local`, so the local stack must have been started by
the CLI from this checkout — which steps 1–2 above already do. The tests
invoke the pinned CLI's JavaScript entry point with Node on Unix and Windows.

### The stubbed E2E stack needs the same unpause

The Playwright suite (`npm run test:e2e`, run recipe in
`context/foundation/test-plan.md` §6.3) submits Cloud jobs against a local
stack, so after `npx supabase db reset` unpause that stack's policy, then check
it took:

```bash
npx supabase db query --local "update public.cloud_settings set paused = false, global_daily_cap = 1000000, global_monthly_cap = 1000000, global_daily_budget_usd = null, global_monthly_budget_usd = null"
npx supabase db query --local "select paused, global_daily_cap, global_monthly_cap from public.cloud_settings"
```

In `.dev.vars` (the Worker), keep `CLOUD_PIPELINE_ENABLED=false` and leave
`CLOUD_DAILY_CAP` unset, so the database caps apply. The Edge Function's serve
env (`supabase/functions/.env`) is different: the Sunburst spec needs
`CLOUD_PIPELINE_ENABLED=true` there, with the other lines listed in
`context/foundation/test-plan.md` §6.3. The CI `e2e`
job runs the same update and fails if the row does not hold those values. This
fixture is for an ephemeral local stack only: never run it against a linked or
production project.

## How this runs in CI

This suite **is** wired into CI. The workflow's `integration` job
(`.github/workflows/ci.yml`) boots an **ephemeral local Supabase** on the
runner — the same `npx supabase start` → `npx supabase db reset` → `npm test`
flow documented above — and runs the full suite (including
`jobs.rls.test.ts`) on every push and PR to `master`. No GitHub secrets are
needed: `supabase start` generates the local keys, so the job also runs on
fork PRs. It is a **separate** job from the prod-secret `build`, so the local
credentials it exports can never bleed into the production build. `deploy`
gates on this job passing.

The steps above are still the way to run the suite **locally**.
