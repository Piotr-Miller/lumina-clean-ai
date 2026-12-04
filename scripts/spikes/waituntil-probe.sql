-- waitUntil probe runner — change `cloud-ai-provider-seam`, Phase 1. LOCAL ONLY.
--
-- Calls the `waituntil-probe` function through pg_net the way the
-- `jobs_enqueue_webhook` trigger calls `enhance/start`
-- (supabase/migrations/20260608120000_jobs_webhook_vault.sql): POST to the
-- function URL, the shared bearer, a JSON body carrying the job id. Two
-- deliberate differences, both recorded in the evidence:
--   * timeout_milliseconds => 2000, explicit. The installed pg_net default
--     differs by install (local 0.20.4: 5000 ms; Supabase docs: 2000 ms), so the
--     explicit limit makes a response slower than the 2 s target fail locally
--     (re-review 2, F16). The installed default is printed first.
--   * the body adds the probe's own fields (marker, sleepSeconds, objectPath,
--     delayLookupMs), so the durable write is correlated to this request.
--
-- Run inside the local DB container (no host psql needed), one case per call:
--   podman exec -i supabase_db_10x-astro-starter psql -U postgres -X \
--     -v url='http://supabase_kong_10x-astro-starter:8000/functions/v1/waituntil-probe' \
--     -v secret="$DB_WEBHOOK_SECRET" -v marker=case-40s-1 -v sleep_s=40 \
--     -v object_path=probe/case-40s-1.jpg -v delay_lookup_ms=0 -v wait_s=50 \
--     < scripts/spikes/waituntil-probe.sql
--
-- Precondition: the `jobs_enqueue_webhook` trigger must be UNWIRED — neither
-- `edge_function_url` nor `db_webhook_secret` in Vault. The runner inserts one
-- ordinary queued `bread` job per case; on a wired stack that INSERT would also
-- fire the real `enhance/start`. The runner checks this and aborts before any
-- write (impl review phase 1, F1).
--
-- Use a fresh marker per call: the log table rejects a repeated
-- (marker, step), so an old `done` row can never be read as this call's
-- (impl review phase 1, F2).
-- Clean up afterwards:
--   delete from public.jobs where source_path like 'probe/%';
--   drop table public.waituntil_probe_log;

\set ON_ERROR_STOP on
\pset pager off

do $$
begin
  if exists (select 1 from vault.secrets where name in ('edge_function_url', 'db_webhook_secret')) then
    raise exception 'waituntil-probe: jobs_enqueue_webhook is wired in this database (Vault edge_function_url / db_webhook_secret present); a probe job INSERT would also fire the real enhance/start. Run the probe only on a stack whose webhook is unwired.';
  end if;
end $$;

-- Durable-write target. Local scratch, not a migration.
create table if not exists public.waituntil_probe_log (
  id bigint generated always as identity primary key,
  marker text not null,
  step text not null,
  detail jsonb,
  at timestamptz not null default now()
);
create unique index if not exists waituntil_probe_log_marker_step
  on public.waituntil_probe_log (marker, step);
alter table public.waituntil_probe_log enable row level security;
grant select, insert on public.waituntil_probe_log to service_role;
notify pgrst, 'reload schema';

\echo '== installed pg_net and http_post signature'
select extversion as pg_net_version from pg_extension where extname = 'pg_net';
select pg_get_function_arguments(p.oid) as http_post_arguments
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'net' and p.proname = 'http_post';

-- One queued probe job on the existing `bread` path.
insert into public.jobs (user_id, source_path, path_id)
select id, :'object_path', 'bread' from auth.users order by created_at limit 1
returning id as job_id \gset

select pg_sleep(1);  -- let PostgREST pick up the schema reload on the first run

select net.http_post(
  url := :'url',
  headers := jsonb_build_object('Authorization', 'Bearer ' || :'secret', 'Content-Type', 'application/json'),
  body := jsonb_build_object(
    'jobId', :'job_id',
    'marker', :'marker',
    'sleepSeconds', (:'sleep_s')::int,
    'objectPath', :'object_path',
    'delayLookupMs', (:'delay_lookup_ms')::int),
  timeout_milliseconds := 2000
) as request_id \gset

insert into public.waituntil_probe_log (marker, step, detail)
values (:'marker', 'requested', jsonb_build_object('request_id', :request_id, 'job_id', :'job_id'));

\echo '== waiting for the background task'
select pg_sleep((:'wait_s')::int);

\echo '== pg_net response for this request id'
select id as request_id, status_code, timed_out, error_msg, content::text as body, created
  from net._http_response where id = :request_id;

\echo '== probe log for this marker'
select step, detail, at from public.waituntil_probe_log where marker = :'marker' order by at, id;
