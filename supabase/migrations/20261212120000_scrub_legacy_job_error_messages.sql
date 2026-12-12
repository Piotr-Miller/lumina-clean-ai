-- Migration: rewrite legacy `jobs.error_message` text to app text (change
-- `cloud-error-message-leak`, Phase 3).
--
-- `jobs.error_message` is readable by its owner over the Data API and Realtime
-- (`jobs_select_own` and the table-level `grant select` to authenticated,
-- 20260528120000_create_jobs_table.sql). Since Phase 2 every writer stores only
-- a fixed record sentence chosen by `error_code` (`src/lib/services/job-failure.ts`,
-- `JOB_FAILURE_RECORD`). Rows written before that — and by a pre-fix Edge
-- Function still running during the rollout — can hold raw upstream or internal
-- text: Deno's `Signal timed out.`, a Replicate 502 HTML page, a vendor status
-- line. Job rows are never deleted, so without this rewrite that text stays
-- readable by its owner indefinitely.
--
-- `public.scrub_legacy_job_error_messages()` sets `error_message`, on every row
-- where it is not null and differs from the target, to:
--   * the record sentence of the row's `error_code` when that code is one of
--     the `JobErrorCode` values (`src/types.ts`);
--   * null for any other code, or no code.
-- A null `error_message` is never filled in. No other column is written; the
-- `jobs_set_updated_at` trigger still advances `updated_at` on each rewritten
-- row, as on any update. Admission and result retention read `created_at`, so
-- neither moves. Returns the number of rows rewritten, so a second call returns
-- 0. Diagnostic text that only ever lived in a legacy row — chiefly Bread's
-- `replicate_failed` text — is erased by the rewrite (owner decision, F1 triage,
-- 2026-12-12).
--
-- The sentences below are the SAME literals as `JOB_FAILURE_RECORD`; change the
-- two together. `tests/jobs.rls.test.ts` (3a) checks every code against the
-- TypeScript map, so a drift fails there.
--
-- Run it again after the Edge Function deploy has drained (plan.md § Migration
-- Notes): it is idempotent.
--
-- Grant model: `SECURITY INVOKER`, `search_path = ''`, execute for service_role
-- only — the `admit_cloud_job` pattern. service_role has UPDATE on public.jobs
-- (20260804212000_explicit_service_role_grants_on_jobs.sql) and BYPASSRLS.

create or replace function public.scrub_legacy_job_error_messages()
  returns integer
  language plpgsql
  security invoker
  set search_path = ''
as $$
declare
  rewritten integer;
begin
  with record (code, sentence) as (
    values
      ('start_failed', 'Cloud processing failed.'),
      ('provider_rate_limited', 'The model provider was rate-limiting requests.'),
      ('moderation_blocked', 'The model provider''s safety filter blocked the result.'),
      ('provider_timeout', 'The model provider did not answer in time.'),
      ('provider_billing_limit', 'The model provider''s spend or billing limit was reached.'),
      ('replicate_failed', 'The model prediction failed.'),
      ('input_has_alpha', 'The image has a transparency layer the model cannot read.'),
      ('callback_failed', 'The model result could not be stored.'),
      ('timeout', 'No result arrived before the time limit.'),
      ('canceled', 'The job was canceled by its owner.'),
      ('abandoned', 'The job stalled with no terminal event and was reclaimed.')
  ),
  target as (
    select j.id, j.error_code as code, j.error_message as message, r.sentence
      from public.jobs as j
      left join record as r on r.code = j.error_code
     where j.error_message is not null
       and j.error_message is distinct from r.sentence
  )
  -- `target` reads the statement's snapshot. When the UPDATE waits on a
  -- concurrent writer, Read Committed re-checks only this WHERE against the
  -- row's newest version, never `target`. Requiring the code and message the
  -- candidate was chosen by to still be there makes such a row a skip: a newer
  -- writer's code and sentence stay as written, and an overlapping call does
  -- not count a row the other one already rewrote.
  update public.jobs as j
     set error_message = t.sentence
    from target as t
   where j.id = t.id
     and j.error_code is not distinct from t.code
     and j.error_message is not distinct from t.message;

  get diagnostics rewritten = row_count;
  return rewritten;
end;
$$;

comment on function public.scrub_legacy_job_error_messages() is
  'Rewrites legacy jobs.error_message text to the record sentence of the row''s error_code (null for an unknown code). Idempotent; returns rows rewritten. service_role only. Change cloud-error-message-leak.';

-- A new function takes Postgres's default EXECUTE-to-PUBLIC grant; revoke it.
revoke all on function public.scrub_legacy_job_error_messages() from public;
revoke all on function public.scrub_legacy_job_error_messages() from anon, authenticated;
grant execute on function public.scrub_legacy_job_error_messages() to service_role;

-- Rewrite what is there now. Re-run after the Edge deploy has drained.
select public.scrub_legacy_job_error_messages();
