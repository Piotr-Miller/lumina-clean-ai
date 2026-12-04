-- Migration: a provider column on Cloud AI paths and a provider-neutral
-- "reached the provider" marker on jobs (change `cloud-ai-provider-seam`,
-- Phase 2).
--
-- ---------------------------------------------------------------------------
-- WHY
-- ---------------------------------------------------------------------------
-- A counted job was `status <> 'failed' or replicate_prediction_id is not null`.
-- The id is Replicate's, and it was written AFTER the provider call, so:
--   * a provider that is not Replicate (GPT-Image-2.6 Sunburst, next change)
--     never sets it, and its failed jobs would silently stop counting;
--   * a Bread job that failed after Replicate had created a prediction, but
--     before the id was recorded, went uncounted (cloud-ai-paths-admin
--     plan-review F7).
--
-- `jobs.provider_called_at` is the neutral marker. The Edge Function sets it in
-- the SAME UPDATE as the queued -> processing claim, the step immediately before
-- the first billable call, so "claimed for a provider call" and "counts" are
-- one atomic fact. A job claimed for a provider call therefore counts even if
-- the call fails (timeout, 5xx, dropped connection, a Bread 429). A job that
-- fails before the claim (upload race, missing source, missing token) still
-- releases its slot and its estimate.
--
-- The counted-job predicate becomes:
--
--   status <> 'failed' or provider_called_at is not null
--                      or replicate_prediction_id is not null
--
-- The legacy id clause STAYS (plan review F4). There is no backfill: legacy
-- rows with a prediction id keep counting through it, and so does any id an old
-- Edge invocation writes during the rollout window. Legacy failed rows without
-- an id stay uncounted, exactly as before. On rows written before this
-- migration the old and new predicates therefore agree.
--
-- `cloud_paths.provider` names the backend that runs a path. Only `replicate`
-- is allowed today; a new provider widens the CHECK in its own migration,
-- together with the Edge registry entry that implements it.
--
-- ---------------------------------------------------------------------------
-- COMPATIBILITY AND ROLLBACK
-- ---------------------------------------------------------------------------
-- `admit_cloud_job` and `read_cloud_usage` keep their signatures, return types,
-- grants and lock key; only the predicate changes, through `create or replace`.
-- The deployed Worker and the deployed Edge Function keep working on this
-- schema: both new columns are defaulted or nullable, and the old Edge code's
-- prediction id is still counted. Apply this migration BEFORE the merge that
-- deploys the new Edge Function, which reads `provider` and writes the marker
-- (`context/foundation/production-config.md` §7).
--
-- Rollback reverts CODE only and keeps this migration. Restoring the id-only
-- predicate is not a rollback step: a job claimed by the new code that failed
-- without an id would silently stop counting.

-- ---------------------------------------------------------------------------
-- Columns
-- ---------------------------------------------------------------------------
alter table public.cloud_paths
  add column provider text not null default 'replicate'
    check (provider in ('replicate'));

comment on column public.cloud_paths.provider is
  'The backend that runs this path; must match a provider id in the enhance Edge Function registry.';

alter table public.jobs
  add column provider_called_at timestamptz;

comment on column public.jobs.provider_called_at is
  'Set with the queued -> processing claim, immediately before the first billable provider call. A failed job with this set still counts toward Cloud AI caps.';

-- ---------------------------------------------------------------------------
-- Admission: the same function, the widened predicate
-- ---------------------------------------------------------------------------
-- Everything in 20261127120000's header for this function still holds (order of
-- checks, windows from the post-lock timestamp, fail-closed). Only the
-- counted-job predicate differs.
create or replace function public.admit_cloud_job(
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

-- `create or replace` keeps the existing privileges; restated so this file
-- alone documents them.
revoke all on function public.admit_cloud_job(uuid, uuid, text, double precision, double precision, text, integer) from public;
revoke all on function public.admit_cloud_job(uuid, uuid, text, double precision, double precision, text, integer) from anon, authenticated;
grant execute on function public.admit_cloud_job(uuid, uuid, text, double precision, double precision, text, integer) to service_role;

-- ---------------------------------------------------------------------------
-- Usage: the same function, the widened predicate
-- ---------------------------------------------------------------------------
create or replace function public.read_cloud_usage()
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
       -- The counted-job predicate of admit_cloud_job, verbatim.
       and (j.status <> 'failed'::public.photo_job_status
            or j.provider_called_at is not null
            or j.replicate_prediction_id is not null)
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

-- ---------------------------------------------------------------------------
-- The partial index follows the predicate
-- ---------------------------------------------------------------------------
-- Same shape as 20260828120000's index; its predicate must stay textually the
-- counted-job predicate so the planner can match admission's scan to it.
drop index if exists public.jobs_billable_created_at_idx;

create index jobs_billable_created_at_idx
  on public.jobs (created_at)
  where (status <> 'failed'::public.photo_job_status
         or provider_called_at is not null
         or replicate_prediction_id is not null);
