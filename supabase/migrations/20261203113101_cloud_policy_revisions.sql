-- Every policy update advances the edited row's revision, including when
-- activating a path also clears the old path's active flag. The panel must
-- compare the revision it displayed with the one held by the database.

alter table public.cloud_settings add column revision integer not null default 0 check (revision >= 0);
alter table public.cloud_paths add column revision integer not null default 0 check (revision >= 0);

create function public.bump_cloud_policy_revision()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.revision = old.revision + 1;
  return new;
end;
$$;

revoke all on function public.bump_cloud_policy_revision() from public, anon, authenticated;

create trigger cloud_settings_bump_revision
  before update on public.cloud_settings
  for each row execute function public.bump_cloud_policy_revision();

create trigger cloud_paths_bump_revision
  before update on public.cloud_paths
  for each row execute function public.bump_cloud_policy_revision();

-- Replace the former RPC so every path edit checks a revision. Keep the
-- admission lock and validate both the revision and the final state before
-- clearing or setting an active flag. Settings use a filtered UPDATE.
drop function public.update_cloud_path(text, uuid, boolean, boolean, integer, integer, numeric, numeric, numeric);

create function public.update_cloud_path(
  p_path_id            text,
  p_admin              uuid,
  p_enabled            boolean,
  p_activate           boolean,
  p_daily_cap          integer,
  p_monthly_cap        integer,
  p_daily_budget_usd   numeric,
  p_monthly_budget_usd numeric,
  p_est_cost_usd       numeric,
  p_expected_revision  integer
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
  if v_path.revision is distinct from p_expected_revision then
    return 'stale_policy';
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

revoke all on function public.update_cloud_path(text, uuid, boolean, boolean, integer, integer, numeric, numeric, numeric, integer) from public;
revoke all on function public.update_cloud_path(text, uuid, boolean, boolean, integer, integer, numeric, numeric, numeric, integer) from anon, authenticated;
grant execute on function public.update_cloud_path(text, uuid, boolean, boolean, integer, integer, numeric, numeric, numeric, integer) to service_role;
