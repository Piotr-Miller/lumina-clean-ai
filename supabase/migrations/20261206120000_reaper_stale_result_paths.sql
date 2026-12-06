-- Migration: read-only helper that lists stale private `result.*` objects for the
-- scheduled retention reaper (change `sunburst-beta-privacy`, owner decision
-- 2026-12-06: result images are deleted 7 days after they are made).
--
-- Same seam as `stale_source_object_paths` (20260614120000): the reaper deletes
-- objects through the Storage API (`.remove()`), never via SQL, and PostgREST
-- does not expose the `storage` schema, so this SECURITY DEFINER function only
-- SELECTS the stale paths and hands them back.
--
-- Returns the object NAMEs of `photos`-bucket result objects
-- (`{user_id}/{job_id}/result.{attemptId}.{ext}`) older than
-- `older_than_seconds`, oldest first, capped at `max_rows`. The predicate is
-- status-agnostic: a result whose job row is gone is still listed. It never
-- matches a `source.*` object — those have their own 24 h window.
--
-- Grant model: revoke from public/anon/authenticated, execute for service_role
-- (the reaper's client) only.

create or replace function public.stale_result_object_paths(
  older_than_seconds integer,
  max_rows integer
)
  returns table (name text)
  language sql
  security definer
  set search_path = ''
  stable
as $$
  select o.name
  from storage.objects o
  where o.bucket_id = 'photos'
    and o.name like '%/result.%'
    and o.created_at < now() - make_interval(secs => older_than_seconds)
  order by o.created_at asc
  limit max_rows;
$$;

revoke all on function public.stale_result_object_paths(integer, integer) from public;
revoke all on function public.stale_result_object_paths(integer, integer) from anon, authenticated;
grant execute on function public.stale_result_object_paths(integer, integer) to service_role;
