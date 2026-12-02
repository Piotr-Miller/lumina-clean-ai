# Frame Brief: Selectable Cloud AI paths and an admin panel for caps

> Framing step before /rune-plan. This document captures what is _actually_
> at issue, separated from what was initially assumed.

## Reported Observation

The production Cloud AI path is Bread on Replicate, paused since 2026-10-28 (`CLOUD_DAILY_CAP=0`).
The owner wants to keep that path for future use, add a GPT-Image-2.6 Sunburst path, be able to
choose between paths and add more later, and have an admin/config panel to set global and per-path
daily and monthly caps — and wants this to be the change shipped now.

**Observed / inferred**: observed — Bread is the only Cloud path and Cloud is paused. Inferred — that
the four wishes fit one change, and that a second path can be added next to Bread rather than by
restructuring the pipeline.

## Initial Framing (preserved)

- **User's stated cause or approach**: one change covers keeping Bread, adding GPT, choosing between
  paths, and an admin panel; the panel is what makes the paths and caps manageable.
- **User's proposed direction**: implement it now as this change.
- **Pre-dispatch narrowing**: who chooses the path — "not sure yet"; if the work must be split, the
  panel and the caps come first.

## Dimension Map

1. **Pipeline coupling to Bread/Replicate** — a second path assumes a provider seam that may not
   exist.
2. **Cap mechanism** — per-path and monthly caps assume the atomic admission can tell paths and
   months apart, and that counting jobs limits spend.
3. **Admin identity** — a panel assumes an admin role, authorization and access rules exist.
   ← initial framing ("the panel is needed")
4. **GPT delivery prerequisites** — "one change now" assumes the decisions the wider study left open
   can be settled inside it.

## Hypothesis Investigation

| Hypothesis                                                                                   | Falsifier (what would kill it)                                                                       | Evidence                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | Verdict |
| -------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------- |
| 1: the pipeline is Bread/Replicate end to end, so a GPT path is a restructuring              | a server-side provider interface, neutral job columns, a non-webhook completion path — **not found** | `/start` creates a Replicate prediction with a webhook and returns (`supabase/functions/enhance/index.ts:7,335-336`); `/callback` checks the Replicate signature (`:451-488`) and is the only completion path; `/cancel` calls Replicate (`:233-245,686-695`); output fetch allows only `*.replicate.delivery` (`src/lib/services/replicate-webhook.ts:253-260`); `jobs.replicate_prediction_id`, `gamma`, `strength` (`supabase/migrations/20260528120000_create_jobs_table.sql:36`, `20260628190000_add_bread_params_to_jobs.sql:15-16`); `EngineId = "local" \| "cloud"` (`src/lib/engines/types.ts:10`). GPT `images/edits` is synchronous (p95 36.7 s) and returns bytes inline; the provider-call timeout is 30 s (`index.ts:107,354`) and the pg_net trigger sets no timeout (`20260531120000_jobs_enqueue_webhook.sql:40-46`). The Edge Function wall-clock limit is not recorded in the repo. | STRONG  |
| 2: the cap is one global daily job count and cannot express paths, months or money           | a path or month dimension in `admit_cloud_job`, or a cost-based predicate — **not found**            | one lock, today's UTC window, billable = `status <> 'failed' or replicate_prediction_id is not null` (`supabase/migrations/20260828120000_atomic_cloud_daily_cap.sql:89-104`); value from env (`src/pages/api/enhance/cloud/create-job.ts:2,30`), and the migration records it as deliberately not moved into the database. A failed GPT job has no Replicate id, so it would never count even if billed. Unit cost ≈ $0.0006 (Bread, roadmap.md:418) vs ≈ $0.08 billed (GPT, wider verdict), so one job count does not bound spend.                                                                                                                                                                                                                                                                                                                                                                   | STRONG  |
| 3: no admin role exists; a panel is a new security surface and overturns a recorded deferral | an admin role, check or admin page in the app — **not found**                                        | only a service-role client (`src/lib/supabase-admin.ts:29`); PRD § "Admin role — deferred to v2" (`context/foundation/prd.md:173`); roadmap parking item "Admin role + Admin UI" (`context/foundation/roadmap.md:416`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | STRONG  |
| 4: GPT delivery decisions are still open                                                     | a recorded decision on production parameters, cost, cap and altered-content risk — **not found**     | wider Outcome: delivery "settles the production parameters …, cost, the daily cap and the risk of altered content on users' photos. Cloud stays paused until that change ships." (`context/archive/2026-11-21-gpt-image-26-wider/change.md` § Outcome); verdict FAIL, owner decision to ship.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | STRONG  |

## Narrowing Signals

- The panel has one user: the owner. A single allowlisted admin is enough; no role model for several
  people with different rights.
- Caps are wanted in both units: job counts and money.
- Who chooses the path (admin globally, or the user per job) is not decided yet.
- If split, the panel and the caps come first.

## Cross-System Convention

Multi-provider pipelines usually put a provider adapter behind one job record (provider id, provider
job reference, provider-specific parameters) and enforce quotas at the admission point, with spend
caps reserved from an estimate before the call and settled after. Here the admission point already
exists and is atomic (`admit_cloud_job`), which matches the convention; the provider record and the
spend accounting do not exist yet. An admin panel for a single operator is usually a narrow,
allowlisted surface rather than a role system.

## Discriminator Check

No proposed experiment.

## Reframed (or Confirmed) Problem Statement

> **The actual problem to plan around is**: Cloud has one hard-wired provider and one env-held,
> global, daily job-count cap, so neither a second path nor per-path, monthly or money caps — nor a
> panel to set them — can be added without first giving jobs a provider identity and a cost record
> inside the atomic admission.

The four wishes are real, but they are three bodies of work with different risks, not one change:
(a) a provider seam in the pipeline, needed by any second path and by any per-path cap;
(b) the cap model — per path, per month, in counts and money, enforced inside `admit_cloud_job`
and held in the database instead of `CLOUD_DAILY_CAP`; (c) a single-owner admin surface, which
reverses the PRD's v2 deferral and adds security surface. GPT delivery is a fourth, with its own open
decisions. Keeping Bread costs nothing: today's code is the Bread path. The owner's priority (panel
and caps first) is feasible only in an order where the cap model's path and cost dimensions exist
before the panel edits them.

## Confidence

**HIGH** — all four hypotheses have strong evidence and no falsifier, an independent search with no
hypothesis reached the same four areas and the same split, and the narrowing answers settle the
admin scope.

## Verification (2026-11-26, owner chose "verify first")

- **Cited lines re-read** — agent: `index.ts:107` (`OUTPUT_FETCH_TIMEOUT_MS = 30_000`), `:335-336`
  (Replicate webhook), `:354`, `replicate-webhook.ts:253-260` (`*.replicate.delivery` only),
  `engines/types.ts:10`, `jobs_enqueue_webhook.sql:40-46` (no `timeout_milliseconds`),
  `supabase-admin.ts:29`, and `atomic_cloud_daily_cap.sql:35-36` ("The cap VALUE is deliberately not
  moved into the database"). All say what the table says.
- **Supabase limits** — agent, read 2026-11-26 from https://supabase.com/docs/guides/functions/limits,
  https://supabase.com/docs/guides/functions/background-tasks and
  https://supabase.com/docs/guides/database/extensions/pg_net: wall clock 150 s on Free and 400 s on
  paid plans; request idle timeout 150 s (504 if no response by then); CPU 2 s per worker, async I/O
  not counted; `EdgeRuntime.waitUntil` keeps the instance running after the response, within the
  same limits. `net.http_post` defaults to `timeout_milliseconds = 2000`; the docs do not say what
  happens to the called function when pg_net gives up first. So a ~37 s (p95) synchronous GPT call
  fits the function's limits, but not inside the 2 s window of the trigger's request: it needs a
  background task or another trigger shape, and the pg_net behaviour needs a test.
- **Supabase plan tier** — agent, 2026-11-26, Management API `GET /v1/organizations/{slug}`: the
  organization holding `luminaclean-prod` is on the **free** plan, so the Edge Function wall clock is
  **150 s** (the same as the idle timeout). GPT p95 36.7 s fits; the study allowed up to 900 s per
  call, which does not.

The verification does not change the reframe or the confidence.

## What Changes for /rune-plan

Plan this as a sequence of changes, not one: decide where this change ends (for example the cap model
plus the single-owner panel, with Bread as the only path) and register the rest as follow-up changes.
Open questions to settle in planning or research: who chooses the path; how a money cap is admitted
before the call (estimate or reservation) and settled after; whether the env kill-switch survives as
a fallback; the Supabase Edge Function wall-clock limit for a synchronous GPT call; and the wider
study's open delivery decisions.

## References

- Source files: as cited in the table.
- Related research: none yet.
- Investigation: dimension 1 delegated to a search agent; dimensions 2–4 investigated in this session,
  each narrow (one migration, the PRD/roadmap admin entries, one archived Outcome section).
- Pressure test: independent search sent as:

  ```text
  Observation: today the production Cloud AI path is Bread on Replicate (Cloud is paused, CLOUD_DAILY_CAP=0). The owner wants to keep that path for future use, add a GPT-Image-2.6 Sunburst path, be able to choose between paths and add more later, and have an admin/config panel for global and per-path daily and monthly caps — and wants to ship that as the change now.
  Surface: the repository root, /home/piotrmiller/Source/lumina-clean-ai
  What in this system or design space is most likely responsible? Look without preconception.
  Shell: do not pipe a search into head, tail or grep -v; print the command's exit status before you use its output, and capture the output to a file first when you are allowed to write files.
  ```

  It reached the same four areas and the same three-way split, and added the failed-GPT-job billing
  gap and the migration's recorded decision to keep the cap value in env. Prior occurrences: no
  earlier provider-seam or per-path-cap work in `context/` or the git log.
