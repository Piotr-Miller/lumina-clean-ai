-- Migration: the MAXIM denoise path on Replicate (change `maxim-cloud-path`,
-- Phase 2).
--
-- ---------------------------------------------------------------------------
-- WHAT
-- ---------------------------------------------------------------------------
-- 1. `cloud_paths.provider` accepts `replicate-maxim` as well as `replicate`
--    and `openai`. The Edge registry entry that implements it ships in the same
--    change (`supabase/functions/enhance/providers.ts`, Phase 3).
-- 2. The `maxim` path is seeded DISABLED and INACTIVE. Nothing a user sees
--    changes until the owner enables and activates it in `/admin/cloud`.
--    Path caps 3/day and 30/month, as for `sunburst`.
--
-- Nothing else changes: `admit_cloud_job`, `read_cloud_usage`,
-- `update_cloud_path` and the grants are generic over rows, and Bread stays the
-- active path on a fresh database.
--
-- ---------------------------------------------------------------------------
-- THE ESTIMATE
-- ---------------------------------------------------------------------------
-- $0.0200 per job, by the "highest bound" method of 20261205120000. One MAXIM
-- call on a browser-bounded input (long edge at most 1536 px) took 69-79 s of
-- billed processing at a padded shape the instance had not compiled yet,
-- against 29-32 s for a repeat (change `maxim-cloud-path`, frame.md,
-- "Verification progress"). At Replicate's T4 rate of $0.000225/s that is about
-- $0.018, rounded up. A client that bypasses the browser's redraw can cost more
-- per job; the path's job caps bound the total.
--
-- ---------------------------------------------------------------------------
-- WHY DISABLED
-- ---------------------------------------------------------------------------
-- A MAXIM job sends the user's photo to Replicate. `/privacy` says Replicate is
-- switched off and will not be switched back on before the notice covers it
-- (owner decision 2026-12-06: no DPA, so no transfer). The path is therefore
-- built dark: it may be enabled for a maintainer's smoke behind the DB pause,
-- and activated for users only after Replicate signs a DPA with SCCs and the
-- notice names it (owner decision 2026-12-22).
--
-- Applying this migration before the merge is safe: it only adds a CHECK value
-- and a disabled row, which no deployed Worker or Edge Function can admit a job
-- for.

-- ---------------------------------------------------------------------------
-- Provider CHECK
-- ---------------------------------------------------------------------------
-- The constraint carries the name 20261205120000 gave it. No `if exists`: a
-- different name must fail this migration, not leave the old constraint in
-- place beside the new one.
alter table public.cloud_paths drop constraint cloud_paths_provider_check;
alter table public.cloud_paths
  add constraint cloud_paths_provider_check check (provider in ('replicate', 'openai', 'replicate-maxim'));

-- ---------------------------------------------------------------------------
-- The MAXIM path (disabled, inactive)
-- ---------------------------------------------------------------------------
insert into public.cloud_paths (id, label, provider, enabled, is_active, est_cost_usd, daily_cap, monthly_cap)
values ('maxim', 'MAXIM denoise (Replicate)', 'replicate-maxim', false, false, 0.0200, 3, 30)
on conflict (id) do nothing;
