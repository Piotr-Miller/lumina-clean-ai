# MAXIM path — dark production rollout and hosted smoke

Phase 8 of `context/changes/maxim-cloud-path/plan.md`. Dates are UTC. This record cites master commits only. A branch SHA from PR #416 is dead after the rebase merge (lesson `lessons.md:280-285`).

## Rollout steps

### 1. Dry run — 2026-12-23

`npx supabase db push --dry-run` against the linked production project (exit 0):

```
Would push these migrations:
 • 20261222120000_maxim_path.sql
{"upToDate":false,"dryRun":true,"migrations":["20261222120000_maxim_path.sql"],"seeds":[],"roles":[],...}
```

Only the new migration was listed.

### 2. Push — 2026-12-23T20:16:20Z

The owner approved the push in session. `npx supabase db push --yes` exited 0:

```
Applying migration 20261222120000_maxim_path.sql...
{"upToDate":false,"dryRun":false,"migrations":["20261222120000_maxim_path.sql"],...,"message":"Finished supabase db push."}
```

A dry run immediately after it reported `{"upToDate":true,...,"message":"Remote database is up to date."}`.

The migration was applied before the merge, as Migration Notes allow. `maxim` is seeded disabled and inactive, so the code still on master cannot select it.

### 3. Merge and deploy

- PR #416 was merged by the owner at 2026-12-23T20:21:26Z.
- The merge commit on master is `ffebb8524a177adc1b28b16bacc228edb3ce6c19` (rebase merge; Phase 7 is `ffebb85` on master).
- CI run [51429560307](https://github.com/Piotr-Miller/lumina-clean-ai/actions/runs/51429560307) for that commit concluded `success`:
  - `ci`, `code-reviewer`, `integration` and `e2e` all succeeded;
  - [`deploy`](https://github.com/Piotr-Miller/lumina-clean-ai/actions/runs/51429560307/job/158922779776) succeeded at 20:30:08Z;
  - `deploy-skipped-alarm` was skipped, which is expected when `deploy` ran.
- `npx supabase functions list` shows `enhance` at version 400, updated 2026-12-23T20:30:03Z, inside the deploy job.

### 4. Secrets — 2026-12-23

`npx supabase secrets list -o json` (names and digests only; no value was printed). It lists `REPLICATE_API_TOKEN`, `REPLICATE_WEBHOOK_SIGNING_SECRET` and `EDGE_FUNCTION_URL`, among others.

- `EDGE_FUNCTION_URL`: its SHA-256 digest equals the SHA-256 of the documented `https://tebdkqpgjjypdethpezo.supabase.co/functions/v1/enhance` (`production-config.md`). **Match.**
- `REPLICATE_WEBHOOK_SIGNING_SECRET` against Replicate's real `GET /v1/webhooks/default/secret`, compared by SHA-256: **Match** (2026-12-23). The owner's side ran `check-signing-secret.sh`, with `REPLICATE_API_TOKEN` loaded from a local env file. The token was never printed or typed on a command line. The script compares the SHA-256 of Replicate's `key` with the deployed secret's digest and printed `MATCH`.

## Smoke, under the DB pause

On 2026-12-23 the owner approved a $0.10 cap for the smoke and chose three licensed photos, in this order: 06, 01, 04. Each one is listed in the `FETCH` array of `test-photos/fetch.sh`:

- `06-phone-rain-galaxys24ultra.jpg`, CC BY 4.0, Justauser13;
- `01-aurora-fjord-kirkjufell.jpg`, CC BY-SA 4.0, Oliver Degener; its source is larger than 1536 px;
- `04-phone-whitehouse-iphone13pro.jpg`, CC BY-SA 4.0, 56BeachyL.

| Job | Photo (licensed)                                                            | Condition                                                                                    | Prediction id                | `webhook` set                                                        | `predict_time`  | `total_time`                                                         | Billed vs $0.0200                                                   | Rendered with gamma within 600 s / `canceled`                                                                                                                                                                                                                                                                                                                                                                                           |
| --- | --------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- | ---------------------------- | -------------------------------------------------------------------- | --------------- | -------------------------------------------------------------------- | ------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| (a) | `06-phone-rain-galaxys24ultra.jpg` (preview upright, portrait; Auto γ 1.00) | cold, after idle; submitted 20:48:34Z                                                        | `cnbm0pp8rnrge0d2mjmr49h04m` | yes: host `tebdkqpgjjypdethpezo.supabase.co`, events `["completed"]` | 74.45 s         | 279.30 s (created 20:48:40Z, started 20:52:05Z, completed 20:53:19Z) | ≈ $0.0168 (74.45 s × $0.000225/s), under the $0.0200 estimate       | `succeeded` 285 s after submit (under 600 s). DB job `f2f8eafe…`: `succeeded`, created 20:48:37Z, completed 20:53:24Z (≈ 4 min 47 s), `provider_called_at` set, `est_cost_usd` 0.02. The browser rendered the before/after slider upright, captioned "Original 4284x5712 - result 1152x1536", at Auto γ 1.00. γ 1.00 is the identity LUT, so (a) proves the render path but not a visible brightening.                                  |
| (b) | `01-aurora-fjord-kirkjufell.jpg`                                            | warm; submitted 20:54:28Z, about 1 min after (a) completed                                   | `mf2195s5z9rga0d2mjqr1bg03g` | yes: host `tebdkqpgjjypdethpezo.supabase.co`, events `["completed"]` | 67.10 s         | 67.13 s (created 20:54:32Z, started 20:54:32Z, completed 20:55:39Z)  | ≈ $0.0151, under the $0.0200 estimate                               | `succeeded` about 71 s after submit (under 600 s). DB job `bd42a950…`: `succeeded`, created 20:54:30Z, completed 20:55:42Z (72 s), `est_cost_usd` 0.02. The browser rendered "Original 3840x2560 - result 1536x1024". In the Lead's screenshot the gamma slider sits well above 1.00, about two thirds along the 1.0–1.8 track. That fits S17-01's expected Auto γ 1.5386 (`evaluations/parity-app.json`); the exact value was not read |
| (c) | `04-phone-whitehouse-iphone13pro.jpg`                                       | Start over during processing; `provider_called_at` 20:56:24Z, Start over pressed ≈ 20:56:33Z | `n12nhaz165rgc0d2mjrb4s7wsc` | yes: host `tebdkqpgjjypdethpezo.supabase.co`, events `["completed"]` | none (canceled) | none (created 20:56:25Z, started 20:56:25Z, ended 20:56:36Z)         | ≈ $0.0025 if the 11 s it ran are billed, under the $0.0200 estimate | **`canceled` on Replicate**, ≈ 3 s after Start over. DB job `485232ca…`: `failed`, `error_code` `canceled`, updated 20:56:34Z, `provider_called_at` and prediction id set, so it counts against the caps                                                                                                                                                                                                                                |

The owner had no time, so the Lead ran the smoke on the owner's instruction, in the owner's browser session.

- Setup in `/admin/cloud` (2026-12-23): DB pause on (`cloud_settings` revision 5), `maxim` enabled and active, `sunburst` disabled and inactive. At the end, `sunburst` must be both re-enabled and re-activated.
- **Teardown** (Lead, verified in the production DB):
  - Order: `sunburst` was enabled and made active first, then `maxim` was disabled, then the pause was cleared. So `maxim` was never active without the pause.
  - `cloud_settings`: `paused` false, revision 6, updated 20:58:19Z, global caps 3/day and 30/month, budgets null.
  - `cloud_paths`: `sunburst` enabled and active (3/30, est 0.2100); `maxim` disabled and inactive (3/30, est 0.0200); `bread` disabled.
- **Public page (8.6):** after the restore the home page shows the Sunburst copy. Its FAQ answers "How long does a cloud photo take?" with "Usually under a minute. Cloud AI redraws the whole photo".
- **Side effect:** the three smoke jobs used today's global daily cap, 3 of 3. Public Cloud AI therefore answers `daily_cap_reached` until 00:00 UTC on 2026-12-24.

**Total cost:** ≈ $0.034 (cap $0.10), from `predict_time` × $0.000225/s: (a) $0.0168, (b) $0.0151, (c) ≤ $0.0025, if the 11 s (c) ran are billed. The admission snapshots total $0.06 (3 × `est_cost_usd` 0.02).

## Verdict

**Ready for activation once Phase 9 lands.** The hosted MAXIM path works in production behind the DB pause:

- every prediction was created on the pinned version, with the `completed` webhook to the production Edge Function;
- a cold job finished in 285 s and a warm one in 71 s, both well under the 600 s watchdog;
- each job cost less than the $0.0200 estimate;
- the browser bounded uploads to 1536 px, upright;
- Start over canceled the prediction on Replicate within about 3 s, and the job still counts.

**Limitation, not a failure:** (a) ran at Auto γ 1.00. (b) rendered with the slider well above 1.00, consistent with S17-01's expected Auto γ 1.54, but the exact value was not read. The size of the brightening on the hosted path was not measured, and the live re-tune was not exercised there. Both are proven by the Phase 6 E2E spec and by acceptance rows 5.5 and 5.6 on the local stack. Re-check the live re-tune at the first activation after Phase 9.

**Hold reason for activation:** the DPA. Replicate has not signed one with SCCs, and `/privacy` does not name Replicate (Phase 9, owner decision 2026-12-22).

### How the checks were read

`smoke-predictions.py` ran from a scratch directory with `REPLICATE_API_TOKEN` loaded from the owner's env file, as the owner approved. It makes read-only GETs: the prediction list, filtered to version `494ca4d5…af9f9`, then one single-prediction GET per job. It printed no token and no signed URL. While (a) was still `starting`, its GET had no `webhook` field. Once it `succeeded`, the field was there. So the webhook check is read on a finished prediction.

The billed amount is `predict_time` × $0.000225/s, Replicate's T4 rate the plan's estimate uses. It is not an invoice figure.

**Warm vs. cold.** (b) had no queue: it started 23 ms after it was created, against 205 s for (a). So the instance was warm. Its `predict_time`, 67 s, is still in the first-shape range and not the ≈ 30 s of a repeat. That fits Critical Implementation Details: (a) was portrait at 1152×1536 and (b) is landscape, a new padded shape. A warm instance saves the boot, not the compile for a new shape.
