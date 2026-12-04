# Cloud AI Provider Seam — Plan Brief

> Full plan: `context/changes/cloud-ai-provider-seam/plan.md`
> Research: `context/changes/cloud-ai-provider-seam/research.md`

## What & Why

Cloud AI is hard-wired to Bread on Replicate. The owner decided on 2026-11-25 to ship GPT-Image-2.6 Sunburst, a synchronous OpenAI call, as a second path. That needs three things first:

- a provider interface behind `/start`;
- a "reached the provider" marker for the cost caps that is not a Replicate id;
- a way for a ~37 s synchronous call to answer the database trigger within a 2 s target (the pg_net default is 2000 ms in the Supabase docs but 5000 ms in the local install, so 2 s is a target, not a measured limit).

This change builds that seam with Bread as the only provider. Sunburst is the next change.

## Starting Point

- `/start` always builds a Bread prediction and never reads the job's path.
- `/callback` is the only completion path.
- The counted-job rule (`status <> 'failed' or replicate_prediction_id is not null`) is repeated in `admit_cloud_job`, `read_cloud_usage` and a partial index.
- The prediction id is written after the provider call, so a failed job that reached Replicate can go uncounted (predecessor F7).

## Desired End State

- Every path names its provider in `cloud_paths.provider`, and `/start` dispatches on it.
- Admission reserves one slot and one estimate per job. A failure releases both only while no marker is set: once a job is claimed for a provider call (`jobs.provider_called_at`, or a legacy `replicate_prediction_id`), it keeps counting whatever happens next.
- A synchronous provider answers the trigger at once (202) and does everything else (sign, claim, call, complete) in `EdgeRuntime.waitUntil`.
- Both completion styles share one upload-and-succeed step, with a per-attempt result key so a losing concurrent completion never deletes the winner's result.
- Bread works as before. Cloud stays paused.

## Key Decisions Made

| Decision                                            | Choice                                                                                                                                             | Why (1 sentence)                                                            | Source                  |
| --------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- | ----------------------- |
| Does a claimed job whose provider call fails count? | Yes: once claimed, a failure keeps its reserved slot and estimate, Bread 429 included                                                              | A spend cap must never under-count; this also closes F7                     | Plan (owner, [DEF])     |
| Where the marker lives                              | New `jobs.provider_called_at`, set in the claim UPDATE; the predicate also keeps `replicate_prediction_id`, so no backfill                         | Neutral, written before anything can bill, atomic with the claim            | Plan (owner)            |
| How a path names its provider                       | `cloud_paths.provider` with a CHECK, `'replicate'` only for now                                                                                    | Visible in the DB and panel; unknown providers are rejected by the database | Plan (owner)            |
| Fitting a sync call into the 2 s trigger            | `/start` does one 1500 ms-bounded lookup of the job's provider, answers 202 and continues (sign, claim, call, complete) in `EdgeRuntime.waitUntil` | One entry point and no trigger change; proven first with a free local probe | Plan (owner) / Research |
| Testing without a real sync provider                | Deno tests over an extracted start core and shared completion, plus the probe; existing E2E guards Bread                                           | First tests of Edge routes at all, with no E2E infrastructure rework        | Plan (owner)            |
| Bread parameters (`gamma`, `strength`)              | Left as they are                                                                                                                                   | Keeps this change small; Sunburst may generalise                            | Plan (assumed)          |
| `/cancel` for a sync provider                       | No-op that logs the true reason                                                                                                                    | There is no remote job to stop                                              | Plan (assumed)          |

## Scope

**In scope:**

- the `waitUntil` probe;
- the migration: provider column, marker, predicate at three sites;
- the service helper fixes;
- the provider registry, shared completion and start core in the Edge Function, with Deno tests;
- doc pointer corrections;
- the production migration before the merge.

**Out of scope:**

- the Sunburst provider, its key, parameters and estimate;
- choosing the path per job;
- a new E2E spec or a fake provider in production code;
- hosted verification of `waitUntil`;
- unpausing Cloud.

## Architecture / Approach

The trigger posts `/start` with `{jobId}`. The start core branches on the provider type of the job's path:

- **async (Replicate, today's Bread):**
  1. Load the job and its provider.
  2. Run the pre-claim checks (sign the source, callback URL).
  3. Claim the job: `processing` and `provider_called_at` in one UPDATE.
  4. Await the create call, record the prediction and answer 200. If recording fails, cancel the returned prediction by id.
  5. `/callback` later finishes the job through the shared `completeJobWithResult`.
- Both branches start with one bounded read of the job and its path's provider; the trigger sends only `{jobId}`, so that read is what chooses the mode. It aborts at 1500 ms; on timeout nothing is claimed, a best-effort queued-only failure write releases the reservation, and `/start` answers 503.
- **sync (future GPT):**
  1. Answer 202 right after that read.
  2. Inside `waitUntil`, reuse the row from that read (no second lookup), sign the source, claim it, call the provider, then `completeJobWithResult`.
  3. On any error, run Sentry, a state-specific failure write (queued-only before the claim, processing-only after it, so a failed duplicate cannot fail its peer's job) and a flush.

`completeJobWithResult` uploads to bucket `photos` under the bucket-relative key `{user_id}/{job_id}/result.{attemptId}.{ext}` and deletes only its own object on a definitive loss; if the success write throws, it reads the row back, and any read-back that is not definitive (still `processing`, missing, or failed) is `indeterminate`: the object stays and its key is logged. All three SQL counting sites switch to `status <> 'failed' or provider_called_at is not null or replicate_prediction_id is not null`. The panel shows each path's provider read-only. The browser is untouched: it already relies on Realtime plus a catch-up read.

## Phases at a Glance

| Phase                               | What it delivers                                                                                                                                                      | Key risk                                                                                            |
| ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| 1. `waitUntil` probe                | GO/NO-GO record: under an explicit 2000 ms pg_net timeout, does the function do the lookup, answer 202 and finish a 40–60 s background task; no tracked schema change | Local runtime and pg_net default may differ from hosted (hosted check moves to the Sunburst change) |
| 2. Marker and provider column       | Migration, service helpers, integration tests                                                                                                                         | Predicate drift between admission, usage and the index                                              |
| 3. Registry, completion, start core | Bread behind the seam; first Deno tests of `/start` logic                                                                                                             | Regressing Bread's error classification or race handling                                            |
| 4. Correct the pointers             | AGENTS.md, production-config, cloud-live-smoke, roadmap                                                                                                               | A stale doc still naming the old marker                                                             |
| 5. Production rollout               | Migration on prod before merge; deploy                                                                                                                                | Ordering: the function needs the new columns                                                        |

**Prerequisites:**

- Deno installed locally, needed for Phases 1 and 3; CI already has it.
- The local Supabase stack, which is up.
- Owner access to the production project for Phase 5.

**Estimated effort:** ~3–4 sessions across 5 phases.

## Open Risks & Assumptions

- **`waitUntil` behaviour is proven locally, not hosted.** 2026-12-04: the local probe recorded **GO** (`evaluations/waituntil-probe.md`), with 202 in 20–48 ms under an explicit 2000 ms pg_net timeout and 10–60 s background tasks completed. On a NO-GO the plan would have returned to `/rune-plan`. The alternatives were a longer pg_net timeout or a separate entry point.
- **The counting change is visible.** A claimed Bread job that fails on a 429 now uses a slot, which costs headroom under a cap of 3 a day. This was decided deliberately.
- **Hosted `waitUntil` is only exercised once Sunburst ships.** Until then, the sync path is proven by unit tests and the local probe only.

## Success Criteria (Summary)

- The local probe shows a pg_net-triggered function doing the same joined lookup, answering 202 under an explicit 2000 ms timeout, and finishing a 60 s background task, while a deliberately slow lookup times out.
- Admission, panel usage and the index all use the same three-clause rule — `status <> 'failed' or provider_called_at is not null or replicate_prediction_id is not null` — over UTC day and month windows keyed to admission time, and the integration tests pin the decided cases.
- Bread passes the existing unit, integration and E2E suites unchanged, and the new Deno tests cover both provider modes.
