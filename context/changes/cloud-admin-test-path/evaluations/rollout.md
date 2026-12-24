# Admin test path — production rollout and hosted smoke

Phase 5 of `context/changes/cloud-admin-test-path/plan.md`. Dates are UTC. This record cites master commits only, because a branch SHA from PR #422 is dead after the rebase merge (lesson `lessons.md:280-285`).

The owner approved the whole rollout in session on 2026-12-24: push and PR, `db push`, the merge after green CI, and a hosted smoke capped at $0.05.

## Rollout steps

### 1. Dry run and push — 2026-12-24

`npx supabase db push --dry-run` against the linked production project exited 0 and listed only the new migration:

```
Would push these migrations:
 • 20261223120000_admin_test_path.sql
{"upToDate":false,"dryRun":true,"migrations":["20261223120000_admin_test_path.sql"],...}
```

`npx supabase db push --yes` ran from 19:30:31Z to 19:30:36Z and exited 0:

```
Applying migration 20261223120000_admin_test_path.sql...
{"upToDate":false,"dryRun":false,"migrations":["20261223120000_admin_test_path.sql"],...,"message":"Finished supabase db push."}
```

A dry run right after it reported `{"upToDate":true,...,"message":"Remote database is up to date."}`.

The migration went in before the merge, as Migration Notes allow. The new `p_allow_test_path` defaults to `false`, so the Worker that was still deployed resolved its 8-key call to the new function and could not unlock a test path.

### 2. Merge and deploy

- The Lead merged PR #422 at 2026-12-24T19:37:04Z, with the owner's approval. The PR's required checks all passed at head `ba7f9ca`: `ci`, `code-reviewer`, `integration` and `e2e`. The advisory `ai-review` passed too.
- It was a rebase merge. The last commit on master is `ef9803353d862357b23d6075aec7cd3968ffb510`.
- CI run [51654226344](https://github.com/Piotr-Miller/lumina-clean-ai/actions/runs/51654226344) for that commit succeeded:
  - `ci`, `code-reviewer`, `integration` and `e2e` all passed;
  - `deploy` passed at 19:45:32Z;
  - `deploy-skipped-alarm` was skipped, as expected when `deploy` runs.
- `npx supabase functions list` shows `enhance` at version 401, updated at 19:45:27Z, during the deploy job.

### 3. Production state after deploy — 2026-12-24T19:47Z

Read-only queries against the linked project:

- `cloud_settings`: `paused = false`, `admin_test_path_id = null`.
- `cloud_paths`: `sunburst` enabled and active; `bread` and `maxim` disabled and inactive.
- `pg_proc` holds exactly one `public.admit_cloud_job`, so the 8-argument overload is gone.

The signed-out home page (`curl https://luminacleanai.com/`, HTTP 200) shows the Sunburst "Generative edit" copy and no "Admin test path" notice.

## Smoke — 2026-12-24

The owner signed in at luminacleanai.com, and the Lead ran the procedure from `context/foundation/cloud-live-smoke.md` in the owner's browser. The owner had approved the smoke with a $0.05 cap. Before it, production had counted 0 jobs that day.

1. **21:37Z, test path set.** The Lead set the admin test path to `maxim` in `/admin/cloud` and saved the global limits. The pause stayed off and the caps stayed at 3/day and 30/month. The panel answered "Saved." and showed the banner "Admins are on the test path maxim (disabled for the public)".
2. **21:37:59Z, one licensed photo submitted as the owner.** The photo was `01-aurora-fjord-kirkjufell.jpg`, CC BY-SA 4.0, Oliver Degener, listed in `test-photos/fetch.sh`.
   - **The owner's page.** It showed the notice "Admin test path: maxim. Only admins see this; jobs count toward every cap." and MAXIM's brightness-only panel at Auto γ 1.54. That fits S17-01's expected Auto γ 1.5386.
   - **The job.** `1a388f14-f004-49e6-be09-4151e7137f5c`, `path_id = maxim`, `est_cost_usd` 0.0200, `provider_called_at` 21:38:01Z, `succeeded` at 21:40:31Z, about 2 min 32 s after submit.
   - **The prediction.** `d9g87jjm89rge0d2n7yt3bfpb8`, `succeeded`. Its webhook host is `tebdkqpgjjypdethpezo.supabase.co` with events `["completed"]`. `predict_time` 72.62 s, `total_time` 146.27 s. It was billed at about $0.0163 (72.62 s × $0.000225/s), under the $0.0200 estimate and the $0.05 cap.
   - **The result.** The browser rendered the before/after slider, captioned "Original 3840×2560 · result 1536×1024".
3. **21:41:03Z, signed-out check, with the test path still set.** `curl https://luminacleanai.com/` (HTTP 200) found the Sunburst "Generative edit" copy 3 times, and no "Admin test path", "maxim" or "Denoise strength".
4. **21:41Z, test path cleared.** The Lead set the admin test path back to None and saved ("Saved."). The panel then read 1 job today (est. $0.0200) and 16 this month. A read-only query at 21:41:28Z confirmed `admin_test_path_id = null` and `paused = false`, with `sunburst` enabled and active and `bread` and `maxim` disabled and inactive.

The page's "How it works" copy still names OpenAI on the owner's test-path page. That is by design: landing copy follows the public path for everyone (plan Definitions).
