# Privacy Notice and 7-Day Result Retention — Plan Brief

> Full plan: `context/changes/sunburst-beta-privacy/plan.md`

## What & Why

Before the public Sunburst beta opens, users need to be told where their photos go and for how long. The site needs a privacy notice, a contact address and a promise it actually keeps. Today it has no privacy page or contact address, and it keeps result images forever.

## Starting Point

- An hourly reaper already deletes uploaded source photos within 24 h, even while Cloud AI is paused.
- Result images and job records are never deleted, and there is no account deletion.
- The Sunburst FAQ leaves out any retention claim until OpenAI's terms are checked. They now are: no training by default, and 30-day abuse-monitoring retention for image edits.

## Desired End State

- `/privacy` names the controller and `privacy@luminacleanai.com` and lists every processor, retention period, cookie and user right, with a link to it on every page.
- Result images are deleted within 7 days, existing ones included.
- The FAQ states each retention period truthfully on both Cloud AI paths.
- `production-config.md` holds the steps for deleting an account by hand.

## Key Decisions Made

| Decision                       | Choice                                                           | Why (1 sentence)                                | Source           |
| ------------------------------ | ---------------------------------------------------------------- | ----------------------------------------------- | ---------------- |
| Gate the beta                  | Privacy page first                                               | Users' photos go to a new third party (OpenAI). | Owner 2026-12-06 |
| Contact                        | `privacy@luminacleanai.com`                                      | Only a no-reply address existed.                | Owner            |
| Result retention               | Deleted after 7 days (threshold 167 h with an hourly tick)       | Mirrors the source rule of 23 h + 1 h ≤ 24 h.   | Owner + Plan     |
| Account deletion               | On an emailed request, by hand, within 30 days                   | Self-service deletion is a larger change.       | Owner            |
| Job records                    | Kept until the account is deleted                                | The admission caps count them.                  | Plan             |
| Controller name, Sentry region | Supplied by the owner before Phase 2 commits                     | A public legal page must not guess.             | Owner            |
| Mechanism                      | A third pass in the existing reaper plus a service-role-only RPC | Reuses a proven path that runs while paused.    | Plan             |

## Scope

**In scope:** the `/privacy` page and footer; deleting results after 7 days; FAQ wording; the deletion procedure; updating every stale retention pointer; the production rollout.

**Out of scope:** self-service account deletion; terms of service or a cookie banner; stripping EXIF on the Bread path; OpenAI zero data retention or DPA; lifting the pauses; legal review.

## Architecture / Approach

The pg_cron `reaper-hourly` job calls Edge `/reap`, which runs `sweepAbandonedSourcesGlobally`. That function gains pass 3: the new RPC `stale_result_object_paths` lists result images older than 167 h, and pass 3 deletes them through the Storage API and reports `resultsDeleted`. `/privacy` is a prerendered Astro page that is automatically in the sitemap, and a footer in `Layout.astro` links to it.

## Phases at a Glance

| Phase                           | What it delivers                                        | Key risk                                                        |
| ------------------------------- | ------------------------------------------------------- | --------------------------------------------------------------- |
| 1. Delete results after 7 days  | RPC, reaper pass 3, real-storage tests                  | Matching `source.*` by mistake; a deliberate break guards it    |
| 2. Privacy notice, footer, copy | `/privacy`, footer, FAQ, deletion procedure, pointers   | A statement that does not match the code                        |
| 3. Production rollout           | Migration, deploy, verified tick, owner inputs, mailbox | Old results are deleted on the first tick, and that is intended |

**Prerequisites:** the owner creates the `privacy@luminacleanai.com` mailbox or alias, and supplies the controller name and the Sentry region before Phase 2 commits.

**Estimated effort:** about 1 session across 3 phases.

## Open Risks & Assumptions

- The wording is not legal advice; the owner checks it.
- The first production tick deletes every result older than 7 days at up to 100 per hour.
- Any legal obligation beyond the notice (for example, a ToS) is the owner's call.

## Success Criteria (Summary)

- A visitor can read who handles their data, where it goes and for how long, from every page.
- No result image in production is older than 7 days.
- After this, the owner can lift the pauses with the notice in place.
