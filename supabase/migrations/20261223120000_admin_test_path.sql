-- Migration: an admin test path (change `cloud-admin-test-path`, Phase 1).
--
-- ---------------------------------------------------------------------------
-- WHAT
-- ---------------------------------------------------------------------------
-- 1. `cloud_settings.admin_test_path_id`: the one Cloud AI path a maintainer
--    (a uuid in `ADMIN_USER_IDS`) may submit to while the public keeps the
--    active path. Nullable; null means none, and admission then behaves exactly
--    as before. A foreign key to `cloud_paths(id)`, so an unknown id is refused
--    (SQLSTATE 23503). The existing grants on the table already cover the new
--    column (service_role SELECT and UPDATE only) and RLS is unchanged.
-- 2. `admit_cloud_job` gains a trailing `p_allow_test_path boolean default
--    false`.
--
-- ---------------------------------------------------------------------------
-- WHAT THE NEW ARGUMENT UNLOCKS, AND WHAT IT DOES NOT
-- ---------------------------------------------------------------------------
-- It unlocks exactly one thing: when it is exactly `true`, the settings name a
-- test path, and `p_path_id` equals that id, the job is admitted on the test
-- path's row WHATEVER ITS `enabled` OR `is_active`. `maxim` can therefore stay
-- disabled for the public (owner decision 2026-12-23: `enabled` keeps meaning
-- "may be activated for the public") and still be tested by a maintainer.
--
-- It does NOT:
--   * skip the DB pause. That is still `p_bypass_pause`'s job alone; a
--     maintainer who wants a test job under a paused database sends both.
--   * skip the env kill-switch: a null or non-positive `p_env_cap` still
--     answers `paused` first, and a missing settings row still answers
--     `paused`.
--   * skip any count or budget. A test job counts toward the global caps and
--     budgets AND the test path's own caps and budgets, under the same advisory
--     lock and the same counted-job predicate, and its row snapshots the test
--     path's id and estimate. Test jobs can therefore use up the global caps
--     for the public; that is accepted (owner decision 2026-12-23).
--   * change anything for any other call. With the flag false or null, with no
--     test path set, or with any `p_path_id` other than the test path's id,
--     the active path is resolved exactly as before, so a maintainer sending
--     the active path's id is admitted on the active path, and a test path
--     changed between page load and submit answers `no_path`.
--
-- The database never sees `ADMIN_USER_IDS`: who is a maintainer is decided by
-- the service-role caller from the session
-- (`src/lib/services/cloud-create-job.handler.ts`, Phase 2).
--
-- ---------------------------------------------------------------------------
-- WHY A SEPARATE ARGUMENT FROM p_bypass_pause
-- ---------------------------------------------------------------------------
-- `p_bypass_pause` is pinned to mean "skip the DB pause and nothing else"
-- (20261205120000, tests/jobs.rls.test.ts). Widening it to also reach a
-- disabled path would change what every existing maintainer call does and
-- what that contract says. Two flags keep each one's reach stated and tested
-- on its own, even though the handler sends both from the same decision.
--
-- ---------------------------------------------------------------------------
-- WHY ONE OVERLOAD, AND WHY THE DEFAULT MAKES MIGRATION-BEFORE-DEPLOY SAFE
-- ---------------------------------------------------------------------------
-- `create or replace` with an extra argument would leave the 8-argument
-- function beside the new one, and an 8-key PostgREST call would be ambiguous
-- between them. So the 8-argument version is dropped and exactly one function
-- remains, as 20261205120000 did for the 7-argument one.
--
-- The new argument defaults to `false`. PostgREST resolves a call once every
-- parameter without a default is supplied, and an omitted defaulted parameter
-- takes its SQL default. So the deployed Worker's 8-key call (and a reverted
-- Worker's, and a 7-key caller's) resolves to this function and is never
-- unlocked, even after the owner sets a test path. This migration can
-- therefore be applied before the merge, with no window in which admission
-- fails, and a code revert needs no migration.
--
-- Everything else is byte-for-byte as in 20261205120000: the fail-closed env
-- cap, the lock key shared with `update_cloud_path`, the windows from the
-- post-lock timestamp, the order of checks, the counted-job predicate (kept
-- identical to `read_cloud_usage` and `jobs_billable_created_at_idx`), the
-- insert, and the grants (service_role only).

-- ---------------------------------------------------------------------------
-- The setting
-- ---------------------------------------------------------------------------
-- `on delete set null`: `cloud_paths` rows are never deleted by the app
-- (service_role has no DELETE), but if one ever is, the setting falls back to
-- none rather than blocking the delete.
alter table public.cloud_settings
  add column admin_test_path_id text references public.cloud_paths (id) on delete set null;

-- ---------------------------------------------------------------------------
-- Admission: one function, with the test path
-- ---------------------------------------------------------------------------
drop function public.admit_cloud_job(uuid, uuid, text, double precision, double precision, text, integer, boolean);

create function public.admit_cloud_job(
  p_job_id          uuid,
  p_user_id         uuid,
  p_source_path     text,
  p_gamma           double precision,
  p_strength        double precision,
  p_path_id         text,
  p_env_cap         integer,
  p_bypass_pause    boolean default false,
  p_allow_test_path boolean default false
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
  -- `least()` or `>=` would never branch and would admit everything). The
  -- bypass does not reach this: the handler sends a positive ceiling for a
  -- maintainer instead of the env `0`.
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

  -- The ONLY place the bypass acts. A missing settings row stays `paused`.
  -- `is not true` rather than `not p_bypass_pause`: an explicit null flag would
  -- make `paused and not null` null, the `if` would not branch, and a paused
  -- database would admit. Only an exact `true` bypasses.
  select * into v_settings from public.cloud_settings where id;
  if not found or (v_settings.paused and p_bypass_pause is not true) then
    return 'paused';
  end if;

  -- The ONLY place the test-path flag acts. `is true`, never `not ... is
  -- false`: a null flag must not unlock anything, for the same reason as the
  -- pause bypass above. A null setting never equals anything, so with no test
  -- path set this branch cannot be taken. No `enabled` / `is_active` filter
  -- here: the test path may stay disabled for the public.
  if p_allow_test_path is true
     and v_settings.admin_test_path_id is not null
     and p_path_id = v_settings.admin_test_path_id then
    select * into v_path from public.cloud_paths where id = v_settings.admin_test_path_id;
    if not found then
      return 'no_path';
    end if;
  else
    select * into v_path from public.cloud_paths where is_active and enabled;
    if not found or (p_path_id is not null and p_path_id <> v_path.id) then
      return 'no_path';
    end if;
  end if;

  -- A COUNTED job: not failed, or claimed for a provider call (the neutral
  -- marker), or carrying a legacy Replicate prediction id. Keep this predicate
  -- identical in read_cloud_usage and in jobs_billable_created_at_idx.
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
    and (status <> 'failed'::public.photo_job_status
         or provider_called_at is not null
         or replicate_prediction_id is not null);

  if v_global_day >= least(v_settings.global_daily_cap, p_env_cap)
     or (v_path.daily_cap is not null and v_path_day >= v_path.daily_cap) then
    return 'daily_cap';
  end if;

  if v_global_month >= v_settings.global_monthly_cap
     or (v_path.monthly_cap is not null and v_path_month >= v_path.monthly_cap) then
    return 'monthly_cap';
  end if;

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

-- A new function takes Postgres's default EXECUTE-to-PUBLIC grant; revoke it.
revoke all on function public.admit_cloud_job(uuid, uuid, text, double precision, double precision, text, integer, boolean, boolean) from public;
revoke all on function public.admit_cloud_job(uuid, uuid, text, double precision, double precision, text, integer, boolean, boolean) from anon, authenticated;
grant execute on function public.admit_cloud_job(uuid, uuid, text, double precision, double precision, text, integer, boolean, boolean) to service_role;
