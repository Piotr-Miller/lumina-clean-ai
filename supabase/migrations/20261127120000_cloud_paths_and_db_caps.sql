-- Migration: Cloud AI admission policy moves into the database — per-path,
-- monthly and money caps, enforced inside the one guarded write
-- (change `cloud-ai-paths-admin`, Phase 1).
--
-- ---------------------------------------------------------------------------
-- WHAT THIS REVERSES, AND WHY
-- ---------------------------------------------------------------------------
-- `20260828120000_atomic_cloud_daily_cap.sql` deliberately kept the cap VALUE out
-- of the database: "`CLOUD_DAILY_CAP` remains the single source of truth for
-- policy; the database owns atomicity only". That held while the policy was ONE
-- integer — a global count of jobs per UTC day.
--
-- The policy now has more dimensions than one env integer can express:
--   * a cap per Cloud AI PATH (today only `bread`; a GPT-Image-2.6 path follows),
--   * a cap per UTC calendar MONTH next to the daily one,
--   * MONEY budgets in estimated USD, globally and per path, daily and monthly,
--   * the active path and a pause flag the owner edits from an admin panel.
-- So the policy values live in `public.cloud_settings` (one row) and
-- `public.cloud_paths` (one row per path). The owner approved this reversal while
-- planning change `cloud-ai-paths-admin` (plan.md § Current State Analysis).
--
-- What did NOT change is the rest of the S-16 rule: admission is still ONE
-- function that takes the SAME transaction-scoped advisory lock, counts and
-- inserts inside it, and fails closed. `CLOUD_DAILY_CAP` survives as an
-- emergency override, passed in as `p_env_cap`:
--   * env `0`            → the Worker answers 503 `cloud_paused` before calling
--                          this function; a null, zero or negative `p_env_cap`
--                          returns `paused` here too, before the lock;
--   * env positive       → a CEILING: the effective global daily cap is
--                          `least(cloud_settings.global_daily_cap, p_env_cap)`;
--   * env unset          → the Worker passes the int4 maximum, so the DB cap rules.
-- The seed below leaves `paused = true`, so applying this migration can never
-- unpause Cloud on its own.
--
-- ---------------------------------------------------------------------------
-- WHY `drop function` FIRST
-- ---------------------------------------------------------------------------
-- The function now returns a TEXT reason instead of a boolean, and Postgres
-- cannot change a return type under `create or replace`. The old signature is
-- dropped and the new one created in the same migration transaction. The
-- deployed Worker calls the OLD signature until it is redeployed, so roll out
-- with env `CLOUD_DAILY_CAP=0` in force (the Worker then never reaches the RPC).
-- Rollback: keep env 0, re-create the boolean function from 20260828120000,
-- then revert the Worker. Keep these tables and columns — job history uses them.
--
-- Everything the atomic-cap header says about (a) why a conditional INSERT does
-- not close the race, (b) why the lock is transaction-scoped and (d) why the
-- function is SECURITY INVOKER still applies verbatim; read it before changing
-- the admission function below.

-- ---------------------------------------------------------------------------
-- Policy tables
-- ---------------------------------------------------------------------------

-- The global policy: exactly one row (`id` is the constant `true`).
create table public.cloud_settings (
  id                        boolean primary key default true check (id),
  -- Required job-count caps across ALL paths. 0 rejects every new job at that level.
  global_daily_cap          integer not null check (global_daily_cap >= 0),
  global_monthly_cap        integer not null check (global_monthly_cap >= 0),
  -- Optional money caps in estimated USD; null = that level is unrestricted.
  -- Postgres sorts numeric NaN above finite amounts, so exclude it explicitly.
  global_daily_budget_usd   numeric(12,4) check (global_daily_budget_usd >= 0 and global_daily_budget_usd <> 'NaN'::numeric),
  global_monthly_budget_usd numeric(12,4) check (global_monthly_budget_usd >= 0 and global_monthly_budget_usd <> 'NaN'::numeric),
  -- DB pause. Defaults ON: a fresh stack admits nothing until someone unpauses it.
  paused                    boolean not null default true,
  updated_at                timestamptz not null default now(),
  -- The admin's auth uuid. No FK: deleting that account must not block it or
  -- rewrite the audit field.
  updated_by                uuid
);

-- One row per Cloud AI path. A new path arrives with its own migration and code.
create table public.cloud_paths (
  id                 text primary key check (id ~ '^[a-z0-9-]{1,32}$'),
  label              text not null,
  enabled            boolean not null,
  is_active          boolean not null default false,
  -- Optional per-path caps; null = unrestricted at that level, 0 = admit none.
  daily_cap          integer check (daily_cap >= 0),
  monthly_cap        integer check (monthly_cap >= 0),
  daily_budget_usd   numeric(12,4) check (daily_budget_usd >= 0 and daily_budget_usd <> 'NaN'::numeric),
  monthly_budget_usd numeric(12,4) check (monthly_budget_usd >= 0 and monthly_budget_usd <> 'NaN'::numeric),
  -- The per-job USD estimate, snapshotted onto `jobs.est_cost_usd` at admission.
  est_cost_usd       numeric(10,4) not null check (est_cost_usd >= 0 and est_cost_usd <> 'NaN'::numeric),
  updated_at         timestamptz not null default now(),
  updated_by         uuid,
  -- An active path is always enabled. To stop admissions with one path, use the
  -- DB pause; the active path cannot be disabled.
  constraint cloud_paths_active_is_enabled check (not is_active or enabled)
);

-- At most one active path.
create unique index cloud_paths_one_active_idx on public.cloud_paths (is_active) where is_active;

create trigger cloud_settings_set_updated_at
  before update on public.cloud_settings
  for each row
  execute function public.set_updated_at();

create trigger cloud_paths_set_updated_at
  before update on public.cloud_paths
  for each row
  execute function public.set_updated_at();

-- Seed. Daily 3 matches the conservative production value; monthly 90 is 30 × 3.
-- Paused: production stays paused after this migration (env 0 is also in force).
insert into public.cloud_settings (global_daily_cap, global_monthly_cap, paused)
values (3, 90, true);

-- Bread's estimate $0.0011 sits just above its highest observed per-run cost,
-- $0.00106 (context/foundation/roadmap.md, Monetization).
insert into public.cloud_paths (id, label, enabled, is_active, est_cost_usd)
values ('bread', 'Bread (Replicate)', true, true, 0.0011);

-- RLS on, no policies. These two policy tables are an exception to retaining
-- Supabase's blanket service_role grants. Its access is SELECT and UPDATE only:
-- migrations provision paths and the singleton. Set the same privileges on
-- existing hosted projects and fresh CLI stacks with different defaults.
alter table public.cloud_settings enable row level security;
alter table public.cloud_paths enable row level security;
revoke all on table public.cloud_settings, public.cloud_paths from public, anon, authenticated, service_role;
grant select, update on table public.cloud_settings, public.cloud_paths to service_role;

-- ---------------------------------------------------------------------------
-- Jobs: a path and a cost snapshot
-- ---------------------------------------------------------------------------
-- Legacy rows take the defaults: they are all Bread jobs, at Bread's estimate.
alter table public.jobs
  add column path_id text not null default 'bread' references public.cloud_paths (id),
  add column est_cost_usd numeric(10,4) not null default 0.0011
    check (est_cost_usd >= 0 and est_cost_usd <> 'NaN'::numeric);

-- ---------------------------------------------------------------------------
-- Admission: one guarded write, every level
-- ---------------------------------------------------------------------------
drop function public.admit_cloud_job(uuid, uuid, text, double precision, double precision, integer);

-- Returns one of: `admitted`, `paused`, `no_path`, `daily_cap`, `monthly_cap`,
-- `daily_budget`, `monthly_budget`. Inserts the job ONLY on `admitted`.
--
-- Order of checks (the first failure wins):
--   1. `p_env_cap` null or <= 0            → paused   (before the lock)
--   2. lock; capture ONE clock_timestamp() after it
--   3. settings row missing or paused      → paused
--   4. no enabled active path, or a non-null `p_path_id` that is not it → no_path
--   5. daily job counts   (global, then path) → daily_cap
--   6. monthly job counts (global, then path) → monthly_cap
--   7. daily USD budgets  (global, then path) → daily_budget
--   8. monthly USD budgets(global, then path) → monthly_budget
-- Counts come first, so a request that is over a daily budget AND over a monthly
-- job count gets `monthly_cap`.
--
-- A COUNTED job is an extant row with `status <> 'failed' or
-- replicate_prediction_id is not null` (the S-05/S-16 billable predicate,
-- unchanged): a queued or processing job reserves its slot and its estimate, and
-- a failure that never reached the provider releases both.
--
-- Windows are half-open UTC intervals derived from the post-lock timestamp: a
-- request that waited on the lock across 00:00 UTC is counted in the NEW day,
-- and its row's `created_at` is that same timestamp. `now()` would be wrong here
-- — it is the transaction START, which precedes the wait for the lock.
create function public.admit_cloud_job(
  p_job_id      uuid,
  p_user_id     uuid,
  p_source_path text,
  p_gamma       double precision,
  p_strength    double precision,
  p_path_id     text,
  p_env_cap     integer
)
  returns text
  language plpgsql
  security invoker
  set search_path = ''
  volatile
as $$
declare
  v_now            timestamptz;
  v_day_start      timestamptz;
  v_day_end        timestamptz;
  v_month_start    timestamptz;
  v_month_end      timestamptz;
  v_settings       public.cloud_settings%rowtype;
  v_path           public.cloud_paths%rowtype;
  v_global_day     bigint;
  v_path_day       bigint;
  v_global_month   bigint;
  v_path_month     bigint;
  v_global_day_usd numeric;
  v_path_day_usd   numeric;
  v_global_mon_usd numeric;
  v_path_mon_usd   numeric;
begin
  -- Fail closed on a bad env cap BEFORE anything else (a null compared with
  -- `least()` or `>=` would never branch and would admit everything).
  if p_env_cap is null or p_env_cap <= 0 then
    return 'paused';
  end if;

  -- The same key as 20260828120000, so path edits (`update_cloud_path`) and every
  -- admission serialize on one transaction-scoped lock.
  perform pg_advisory_xact_lock(20260828140191);

  v_now         := clock_timestamp();
  v_day_start   := date_trunc('day', v_now at time zone 'UTC') at time zone 'UTC';
  v_day_end     := (date_trunc('day', v_now at time zone 'UTC') + interval '1 day') at time zone 'UTC';
  v_month_start := date_trunc('month', v_now at time zone 'UTC') at time zone 'UTC';
  v_month_end   := (date_trunc('month', v_now at time zone 'UTC') + interval '1 month') at time zone 'UTC';

  select * into v_settings from public.cloud_settings where id;
  if not found or v_settings.paused then
    return 'paused';
  end if;

  select * into v_path from public.cloud_paths where is_active and enabled;
  if not found or (p_path_id is not null and p_path_id <> v_path.id) then
    return 'no_path';
  end if;

  -- One scan of this month's counted jobs; the day is a sub-window of the month.
  select
    count(*) filter (where created_at >= v_day_start and created_at < v_day_end),
    count(*) filter (where created_at >= v_day_start and created_at < v_day_end and path_id = v_path.id),
    count(*),
    count(*) filter (where path_id = v_path.id),
    coalesce(sum(est_cost_usd) filter (where created_at >= v_day_start and created_at < v_day_end), 0),
    coalesce(sum(est_cost_usd) filter (where created_at >= v_day_start and created_at < v_day_end and path_id = v_path.id), 0),
    coalesce(sum(est_cost_usd), 0),
    coalesce(sum(est_cost_usd) filter (where path_id = v_path.id), 0)
  into
    v_global_day, v_path_day, v_global_month, v_path_month,
    v_global_day_usd, v_path_day_usd, v_global_mon_usd, v_path_mon_usd
  from public.jobs
  where created_at >= v_month_start
    and created_at < v_month_end
    and (status <> 'failed'::public.photo_job_status or replicate_prediction_id is not null);

  -- Job counts: `>=` so a cap of 0 rejects the first job and `cap - 1` is the
  -- last admitted slot. A null per-path cap leaves that level unrestricted.
  if v_global_day >= least(v_settings.global_daily_cap, p_env_cap)
     or (v_path.daily_cap is not null and v_path_day >= v_path.daily_cap) then
    return 'daily_cap';
  end if;

  if v_global_month >= v_settings.global_monthly_cap
     or (v_path.monthly_cap is not null and v_path_month >= v_path.monthly_cap) then
    return 'monthly_cap';
  end if;

  -- Money: admit while usage + this job's estimate is AT MOST the budget
  -- (equality admits, including an estimate of 0 against a budget of 0).
  if (v_settings.global_daily_budget_usd is not null
        and v_global_day_usd + v_path.est_cost_usd > v_settings.global_daily_budget_usd)
     or (v_path.daily_budget_usd is not null
        and v_path_day_usd + v_path.est_cost_usd > v_path.daily_budget_usd) then
    return 'daily_budget';
  end if;

  if (v_settings.global_monthly_budget_usd is not null
        and v_global_mon_usd + v_path.est_cost_usd > v_settings.global_monthly_budget_usd)
     or (v_path.monthly_budget_usd is not null
        and v_path_mon_usd + v_path.est_cost_usd > v_path.monthly_budget_usd) then
    return 'monthly_budget';
  end if;

  insert into public.jobs (
    id, user_id, status, source_path, gamma, strength, path_id, est_cost_usd, created_at, updated_at
  )
  values (
    p_job_id,
    p_user_id,
    'queued'::public.photo_job_status,
    p_source_path,
    p_gamma,
    p_strength,
    v_path.id,
    v_path.est_cost_usd,
    v_now,
    v_now
  );

  return 'admitted';
end;
$$;

revoke all on function public.admit_cloud_job(uuid, uuid, text, double precision, double precision, text, integer) from public;
revoke all on function public.admit_cloud_job(uuid, uuid, text, double precision, double precision, text, integer) from anon, authenticated;
grant execute on function public.admit_cloud_job(uuid, uuid, text, double precision, double precision, text, integer) to service_role;

-- ---------------------------------------------------------------------------
-- Path edits: one locked RPC applies the whole path form
-- ---------------------------------------------------------------------------
-- Returns `updated`, `unknown_path`, `disabled_path` (activating a path the form
-- leaves disabled) or `active_path_must_stay_enabled` (disabling the currently
-- active path). Every rejection is decided BEFORE any write, so a rejected edit
-- leaves values, flags and audit fields intact.
--
-- `p_activate = false` leaves the active designation as it is. Activating a
-- different path clears the former flag in one statement and sets the target in
-- a second statement, inside this transaction and under the admission lock, so
-- admission never sees zero or two active paths and two concurrent activations
-- cannot both win. Out-of-range values fail the table checks and raise.
create function public.update_cloud_path(
  p_path_id            text,
  p_admin              uuid,
  p_enabled            boolean,
  p_activate           boolean,
  p_daily_cap          integer,
  p_monthly_cap        integer,
  p_daily_budget_usd   numeric,
  p_monthly_budget_usd numeric,
  p_est_cost_usd       numeric
)
  returns text
  language plpgsql
  security invoker
  set search_path = ''
  volatile
as $$
declare
  v_path public.cloud_paths%rowtype;
begin
  if p_enabled is null or p_activate is null then
    raise exception 'update_cloud_path: p_enabled and p_activate are required'
      using errcode = 'null_value_not_allowed';
  end if;

  perform pg_advisory_xact_lock(20260828140191);

  select * into v_path from public.cloud_paths where id = p_path_id for update;
  if not found then
    return 'unknown_path';
  end if;
  if v_path.is_active and not p_enabled then
    return 'active_path_must_stay_enabled';
  end if;
  if p_activate and not p_enabled then
    return 'disabled_path';
  end if;

  if p_activate and not v_path.is_active then
    update public.cloud_paths
       set is_active = false, updated_by = p_admin
     where is_active;
  end if;

  update public.cloud_paths
     set enabled            = p_enabled,
         is_active          = is_active or p_activate,
         daily_cap          = p_daily_cap,
         monthly_cap        = p_monthly_cap,
         daily_budget_usd   = p_daily_budget_usd,
         monthly_budget_usd = p_monthly_budget_usd,
         est_cost_usd       = p_est_cost_usd,
         updated_by         = p_admin
   where id = p_path_id;

  return 'updated';
end;
$$;

revoke all on function public.update_cloud_path(text, uuid, boolean, boolean, integer, integer, numeric, numeric, numeric) from public;
revoke all on function public.update_cloud_path(text, uuid, boolean, boolean, integer, integer, numeric, numeric, numeric) from anon, authenticated;
grant execute on function public.update_cloud_path(text, uuid, boolean, boolean, integer, integer, numeric, numeric, numeric) to service_role;

-- ---------------------------------------------------------------------------
-- Usage: today's and this month's counted jobs and estimated USD
-- ---------------------------------------------------------------------------
-- The same half-open UTC windows and counted-job predicate as admission, at ONE
-- as-of timestamp. Aggregated in SQL so the Data API row limit cannot truncate a
-- total, and USD sums are returned as decimal STRINGS (scale 4) so JavaScript
-- floating point never touches them. Every configured path appears, with zeros
-- when it has no jobs. Shape:
--   { "as_of", "day_start", "month_start",
--     "global": { "day": { "jobs", "usd" }, "month": { "jobs", "usd" } },
--     "paths":  { "<id>": { "day": {…}, "month": {…} }, … } }
create function public.read_cloud_usage()
  returns jsonb
  language plpgsql
  security invoker
  set search_path = ''
  volatile
as $$
declare
  v_now         timestamptz := clock_timestamp();
  v_day_start   timestamptz := date_trunc('day', v_now at time zone 'UTC') at time zone 'UTC';
  v_day_end     timestamptz := (date_trunc('day', v_now at time zone 'UTC') + interval '1 day') at time zone 'UTC';
  v_month_start timestamptz := date_trunc('month', v_now at time zone 'UTC') at time zone 'UTC';
  v_month_end   timestamptz := (date_trunc('month', v_now at time zone 'UTC') + interval '1 month') at time zone 'UTC';
  v_result      jsonb;
begin
  with counted as (
    select j.path_id, j.created_at, j.est_cost_usd,
           (j.created_at >= v_day_start and j.created_at < v_day_end) as today
      from public.jobs j
     where j.created_at >= v_month_start
       and j.created_at < v_month_end
       and (j.status <> 'failed'::public.photo_job_status or j.replicate_prediction_id is not null)
  ),
  per_path as (
    select p.id,
           jsonb_build_object(
             'day', jsonb_build_object(
               'jobs', count(c.path_id) filter (where c.today),
               'usd', round(coalesce(sum(c.est_cost_usd) filter (where c.today), 0), 4)::text),
             'month', jsonb_build_object(
               'jobs', count(c.path_id),
               'usd', round(coalesce(sum(c.est_cost_usd), 0), 4)::text)
           ) as usage
      from public.cloud_paths p
      left join counted c on c.path_id = p.id
     group by p.id
  )
  select jsonb_build_object(
           'as_of', v_now,
           'day_start', v_day_start,
           'month_start', v_month_start,
           'global', (
             select jsonb_build_object(
                      'day', jsonb_build_object(
                        'jobs', count(*) filter (where today),
                        'usd', round(coalesce(sum(est_cost_usd) filter (where today), 0), 4)::text),
                      'month', jsonb_build_object(
                        'jobs', count(*),
                        'usd', round(coalesce(sum(est_cost_usd), 0), 4)::text))
               from counted),
           'paths', coalesce((select jsonb_object_agg(id, usage) from per_path), '{}'::jsonb)
         )
    into v_result;
  return v_result;
end;
$$;

revoke all on function public.read_cloud_usage() from public;
revoke all on function public.read_cloud_usage() from anon, authenticated;
grant execute on function public.read_cloud_usage() to service_role;
