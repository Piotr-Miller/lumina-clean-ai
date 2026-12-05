-- Migration: the GPT-Image-2.6 Sunburst path and a maintainer bypass of the DB
-- pause (change `gpt-image-26-sunburst-delivery`, Phase 1).
--
-- ---------------------------------------------------------------------------
-- WHAT
-- ---------------------------------------------------------------------------
-- 1. `cloud_paths.provider` accepts `openai` as well as `replicate`. The Edge
--    registry entry that implements it ships in the same change
--    (`supabase/functions/enhance/providers.ts`).
-- 2. The `sunburst` path is seeded DISABLED and INACTIVE. Nothing a user sees
--    changes until the owner enables and activates it in `/admin/cloud`.
--    Estimate $0.2100 per job: the highest per-attempt bound in the study (the
--    bound formula at 3,686,400 px gives $0.202). Path caps 3/day and 30/month.
-- 3. `admit_cloud_job` gains a trailing `p_bypass_pause boolean default false`.
--
-- ---------------------------------------------------------------------------
-- WHY THE BYPASS SKIPS ONLY THE PAUSE
-- ---------------------------------------------------------------------------
-- Production is paused twice: env `CLOUD_DAILY_CAP=0` and the DB `paused` flag.
-- The owner's hosted pilot of Sunburst must run while public Cloud stays paused,
-- so a maintainer (a uuid in `ADMIN_USER_IDS`) needs a way through both.
--   * The env kill-switch is bypassed in the handler
--     (`src/lib/services/cloud-create-job.handler.ts`, Phase 2), which also
--     decides who is a maintainer. The database never sees that list; it gets
--     only the flag, from the service-role caller.
--   * This function honours the flag for the DB `paused` check and NOTHING
--     ELSE. Every count and budget, global and per path, daily and monthly,
--     still applies to the maintainer, under the same advisory lock. A missing
--     settings row and a null or non-positive `p_env_cap` still return
--     `paused` whatever the flag says (fail closed).
--
-- ---------------------------------------------------------------------------
-- WHY ONE OVERLOAD, AND WHY THE DEFAULT
-- ---------------------------------------------------------------------------
-- Adding an argument with `create or replace` would create a SECOND function
-- next to the 7-argument one. A stale overload would keep a no-bypass path
-- callable, and a 7-key PostgREST call would be ambiguous between the two. So
-- the 7-argument version is dropped and exactly one function remains.
--
-- The new argument defaults to `false`. PostgREST resolves a call once every
-- parameter WITHOUT a default is supplied, and an omitted defaulted parameter
-- takes its SQL default. So a 7-key caller (the deployed Worker, a reverted
-- Worker, the existing integration helpers) resolves to this function, never
-- bypassed. This migration can therefore be applied before the merge, with no
-- window in which admission fails, and a code revert needs no migration.
--
-- Everything else in 20261127120000's and 20261204120000's headers for this
-- function still holds: the order of checks, windows from the post-lock
-- timestamp, the lock key shared with `update_cloud_path`, the counted-job
-- predicate (kept identical to `read_cloud_usage` and
-- `jobs_billable_created_at_idx`), and the grants (service_role only).

-- ---------------------------------------------------------------------------
-- Provider CHECK
-- ---------------------------------------------------------------------------
-- The inline CHECK from 20261204120000 carries Postgres's generated name. No
-- `if exists`: a different name must fail this migration, not leave the old
-- constraint in place beside the new one.
alter table public.cloud_paths drop constraint cloud_paths_provider_check;
alter table public.cloud_paths
  add constraint cloud_paths_provider_check check (provider in ('replicate', 'openai'));

-- ---------------------------------------------------------------------------
-- The Sunburst path (disabled, inactive)
-- ---------------------------------------------------------------------------
insert into public.cloud_paths (id, label, provider, enabled, is_active, est_cost_usd, daily_cap, monthly_cap)
values ('sunburst', 'GPT-Image-2.6 Sunburst (OpenAI)', 'openai', false, false, 0.2100, 3, 30)
on conflict (id) do nothing;

-- ---------------------------------------------------------------------------
-- Admission: one function, with the pause bypass
-- ---------------------------------------------------------------------------
drop function public.admit_cloud_job(uuid, uuid, text, double precision, double precision, text, integer);

create function public.admit_cloud_job(
  p_job_id       uuid,
  p_user_id      uuid,
  p_source_path  text,
  p_gamma        double precision,
  p_strength     double precision,
  p_path_id      text,
  p_env_cap      integer,
  p_bypass_pause boolean default false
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

  select * into v_path from public.cloud_paths where is_active and enabled;
  if not found or (p_path_id is not null and p_path_id <> v_path.id) then
    return 'no_path';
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
revoke all on function public.admit_cloud_job(uuid, uuid, text, double precision, double precision, text, integer, boolean) from public;
revoke all on function public.admit_cloud_job(uuid, uuid, text, double precision, double precision, text, integer, boolean) from anon, authenticated;
grant execute on function public.admit_cloud_job(uuid, uuid, text, double precision, double precision, text, integer, boolean) to service_role;
