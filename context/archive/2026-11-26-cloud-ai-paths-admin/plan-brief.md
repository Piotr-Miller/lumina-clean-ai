# Cloud AI Caps in the Database + Owner Admin Panel — Plan Brief

> Full plan: `context/changes/cloud-ai-paths-admin/plan.md`
> Frame brief: `context/changes/cloud-ai-paths-admin/frame.md`

## What & Why

> **The actual problem to plan around is**: Cloud has one hard-wired provider and one env-held, global, daily job-count cap, so neither a second path nor per-path, monthly or money caps — nor a panel to set them — can be added without first giving jobs a provider identity and a cost record inside the atomic admission.

This change does the first part of that work, which the owner prioritised: the cap model and a single-owner panel. Bread stays the only path. The provider seam and GPT-Image-2.6 delivery follow as separate changes.

## Starting Point

`admit_cloud_job` atomically counts today's billable jobs against one integer, `CLOUD_DAILY_CAP`, read from env (0 = pause). A JS pre-check duplicates that predicate. The app has no admin identity; the PRD deferred admin to v2. Production is paused.

## Desired End State

The owner opens `/admin/cloud` and sees today's and this month's counts and estimated USD for retained jobs, globally and for Bread. They can set global and per-path caps, the per-job estimate, path availability and activation, and DB pause. The active path stays enabled. Every limit is enforced inside one locked database function. Users hitting a monthly limit get a monthly message. Everyone else gets 404 at `/admin`. Production stays paused.

## Key Decisions Made

| Decision        | Choice                                                                                                       | Why (1 sentence)                                                                                       | Source                         |
| --------------- | ------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------ | ------------------------------ |
| Change scope    | Caps + panel, Bread only; seam and GPT are follow-ups                                                        | Path and cost dimensions must exist before the panel edits them; GPT still has open delivery decisions | Frame + Plan (owner)           |
| Monthly         | UTC calendar month                                                                                           | Same clock as the daily cap                                                                            | Plan (owner)                   |
| Money cap       | Per-path estimate at admission, snapshotted on the job, no settlement                                        | Enforceable under the same lock, without a billing API                                                 | Plan (owner)                   |
| Unset cap       | No limit at that level; global daily and monthly job caps are required                                       | Always fails closed through the global caps                                                            | Plan (owner)                   |
| Env override    | Unset uses the DB cap; 0 pauses; a configured positive value caps the global daily limit                     | Keeps the emergency stop available and makes the panel's effective limit explicit                      | Review triage F4               |
| Admin identity  | Env allowlist `ADMIN_USER_IDS` (uuids); non-admins get 404                                                   | An allowlisted account is the sole source of owner access                                              | Plan (owner)                   |
| Path choice     | The owner can activate another enabled path; pause controls admission with Bread alone                       | A whole path edit is atomic and keeps the active path enabled                                          | Plan (owner), review triage F6 |
| Usage cutoff    | The database timestamp after acquiring the admission lock selects the UTC windows and is stored with the job | Usage stays in the same window that enforced admission                                                 | Review triage F8               |
| JS fast path    | Removed                                                                                                      | It saves only an unused signed URL and would duplicate four-level logic                                | Plan (assumed)                 |
| Lesson conflict | Lesson `:240` "keep limit value in app config" deviated from; amendment drafted via `/rune-lesson`           | The owner's decision; the rest of the rule still binds                                                 | Plan                           |

## Scope

**In scope:** `cloud_settings` and `cloud_paths` tables, `jobs.path_id` and `jobs.est_cost_usd`, the multi-level `admit_cloud_job` returning text reasons, `update_cloud_path` and `read_cloud_usage`, the create-job reason mapping and the new `monthly_cap_reached`, the admin allowlist, middleware 404, the panel page and API, unit, integration and E2E tests, the doc pointer sweep, follow-up registration.

**Out of scope:** provider seam, GPT path, actual-cost settlement and accounting that survives job deletion, user path picker, creating paths from the panel, a role system, an audit table, per-user caps, Edge Function changes, unpausing Cloud.

## Architecture / Approach

Worker `create-job` → env pause check → sweep → signed upload URL → `admit_cloud_job`. Under the advisory lock, the RPC captures the admission timestamp and checks settings, path, daily count, monthly count, daily budget and monthly budget in that order. On success it inserts the job with the same timestamp, path id and snapshotted estimate. The panel reads exact SQL aggregates using the same UTC window and counted-job rules, and applies path edits in one transaction. Each admin entry point checks `ADMIN_USER_IDS`.

## Phases at a Glance

| Phase                    | What it delivers                                                                                        | Key risk                                                    |
| ------------------------ | ------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| 1. DB and Worker cutover | Policy schema, caller cutover, explicit grants, isolated test fixtures and concurrency negative control | Atomicity, UTC boundaries and an incompatible RPC signature |
| 2. Worker verification   | Verify the new contract and user messages on the Phase 1 revision                                       | Missing or misleading error copy                            |
| 3. Admin panel           | Allowlist, 404 guard, panel and API                                                                     | New security surface over paid spend                        |
| 4. E2E                   | A non-admin cannot reach `/admin/cloud`                                                                 | —                                                           |
| 5. Record + rollout      | Pointer sweep, PRD/roadmap reversal, follow-ups, prod steps                                             | Stale pointers (recurring failure in this repo)             |

**Prerequisites:** local Supabase stack (podman on this host, see `run-local-stack`); prod `CLOUD_DAILY_CAP=0` stays in force through rollout.
**Estimated effort:** ~3–4 sessions across 5 phases.

## Open Risks & Assumptions

- The seeded values (global 3/day and 90/month, Bread estimate $0.0011) are placeholders the owner sets in the panel.
- Money caps sum snapshotted estimates from retained jobs. Failed rows without a recorded provider id release their reservations, including ambiguous provider outcomes. Auth-user deletion removes that account's jobs from recorded usage. The GPT follow-up needs a provider-neutral marker and its own estimate.
- Apply the production migration by hand before merge while the explicit env pause is in force. The new panel needs the migrated schema and RPCs on first deploy.

## Success Criteria (Summary)

- The owner sets a cap in the panel and the next submission over it is rejected with the right message.
- The count and budget concurrency cases each admit only the last available job, with a lock-less negative control. The existing full browser suite passes against the isolated local policy fixture.
- No non-admin, signed in or not, can see or call the panel.
