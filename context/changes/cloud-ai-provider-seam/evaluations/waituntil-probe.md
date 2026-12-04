# `waitUntil` probe under a pg_net call — evidence

Change `cloud-ai-provider-seam`, Phase 1. Run on 2026-12-04 against the local Supabase stack (Linux, rootless podman).

## Verdict

**GO.** Every case received its 202 under an explicit 2000 ms pg_net timeout. Each one also landed its durable write, correlated to the same request, after the response. That includes the 60 s case and the warm delayed-upload case. The slow-lookup control timed out as required, which shows the gate enforces the 2 s target.

## Question

The trigger `jobs_enqueue_webhook` calls `net.http_post(<fn>/start, bearer, {jobId})`. The question is whether a function called that way can:

1. do the bounded job ⇄ path lookup;
2. answer 202 within the trigger's 2 s target;
3. still finish a 40–60 s task inside `EdgeRuntime.waitUntil`.

The synchronous provider design in Phase 3 depends on a yes.

## Environment

| Item                    | Value                                                                                                                                                                                                                                                                                                                                      |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Supabase CLI            | 2.111.0                                                                                                                                                                                                                                                                                                                                    |
| Edge runtime            | `supabase-edge-runtime-1.74.2` (compatible with Deno v2.1.4), from `npx supabase functions serve waituntil-probe --env-file supabase/functions/.env`                                                                                                                                                                                       |
| pg_net                  | 0.20.4                                                                                                                                                                                                                                                                                                                                     |
| `net.http_post` default | `timeout_milliseconds integer DEFAULT 5000`, read with `pg_get_function_arguments`. The Supabase guide documents 2000 ms, and the hosted default is unverified. The runner therefore overrides the timeout to `2000` explicitly. Production's trigger omits it, so this override is a deliberate probe-only difference (re-review 2, F16). |
| Call path               | DB container → `http://supabase_kong_10x-astro-starter:8000/functions/v1/waituntil-probe`. This is the same Kong route the trigger uses, with the same `Authorization: Bearer <DB_WEBHOOK_SECRET>` header and a JSON body carrying `jobId`.                                                                                                |

## Type check (criterion 1.2)

Run on 2026-12-04 with Deno 2.9.8 (`~/.deno/bin/deno`), before the probe was deleted. The result was exit 0, and the output ended with `Check supabase/functions/waituntil-probe/index.ts` and no diagnostics:

```bash
deno check --config supabase/functions/waituntil-probe/deno.json supabase/functions/waituntil-probe/index.ts
```

The probe carried its own `deno.json`, which mapped `@supabase/supabase-js` to `npm:@supabase/supabase-js@2.99.1` exactly as `enhance/deno.json` does. Without it, `deno check` resolved the bare specifier against the repository's root `node_modules` and failed. The source is not in the repository, because the plan deletes it in the phase commit, so the check cannot be re-run from `de255ec`. The bearer check and the 1500 ms abort are described below. The 1500 ms abort on the real lookup is tested in Phase 3 (impl review phase 1, F3).

## What the probe did

`supabase/functions/waituntil-probe/index.ts` mirrors the planned sync `/start`. It was deleted in this phase's commit; the runner `scripts/spikes/waituntil-probe.sql` stays.

1. **Auth.** It runs the shared-bearer check `enhance` uses, so it needs `verify_jwt = false`. That came from a probe-scoped `config.toml` entry, removed with the probe.
2. **Bounded read.** It reads `jobs` joined to `cloud_paths` through the service-role Data API, as `select("id, status, path_id, cloud_paths!inner(id, enabled)")` with `abortSignal(AbortSignal.timeout(1500))`.
   - It selects existing path columns because `cloud_paths.provider` arrives only in Phase 2 (re-review 2, F15).
   - The join, the grants and the request path are the same as the real lookup will use.
   - An optional `delayLookupMs` sleeps before the read, to stage the slow-lookup control.
3. **202 response.** It answers 202 with `{marker, lookupMs, respondedAfterMs}`.
4. **Task inside `EdgeRuntime.waitUntil`.**
   - It signs `photos/<objectPath>` through the real `signSourceWithRetry` from `enhance/source-sign.ts`.
   - It sleeps `sleepSeconds`.
   - It inserts a `done` row into the scratch table `public.waituntil_probe_log`, keyed by the caller's per-call `marker`. On any error it inserts an `error` row instead.

For each case, the runner:

- inserts one queued probe job on the `bread` path (the trigger is inert locally because the Vault secrets are unset);
- calls `net.http_post(..., timeout_milliseconds := 2000)`;
- stores the returned request id in a `requested` row under the same marker;
- waits, then reads `net._http_response` for that request id and the log rows for that marker.

## Commands

The probe was served with:

```bash
npx supabase functions serve waituntil-probe --env-file supabase/functions/.env
```

Each case was run by a scratch driver that sets `SECRET` from `supabase/functions/.env` and `SRK` from `npx supabase status -o env`. It uploads the source object, before the call or `late:<s>` seconds after it in the background, and then runs:

```bash
curl -X POST "http://127.0.0.1:54321/storage/v1/object/photos/probe/<marker>.jpg" \
  -H "Authorization: Bearer $SRK" -H "Content-Type: image/jpeg" --data-binary probe
podman exec -i supabase_db_10x-astro-starter psql -U postgres -X \
  -v url='http://supabase_kong_10x-astro-starter:8000/functions/v1/waituntil-probe' \
  -v secret="$SECRET" -v marker=<marker> -v sleep_s=<s> -v object_path=probe/<marker>.jpg \
  -v delay_lookup_ms=<ms> -v wait_s=<s> < scripts/spikes/waituntil-probe.sql
```

The cases ran one after another, after a 10 s smoke run, so every case except the smoke run hit a **warm** function.

## Results

| Case                  | Upload                         | pg_net response (request id)                                                            | Probe timings                             | Durable write                                                                          | Pass                                 |
| --------------------- | ------------------------------ | --------------------------------------------------------------------------------------- | ----------------------------------------- | -------------------------------------------------------------------------------------- | ------------------------------------ |
| smoke-10s (cold)      | before                         | 202, `timed_out = f` (1)                                                                | lookup 25 ms, 202 after 31 ms             | `done` at +10.07 s; sign 22 ms, task 10 023 ms                                         | yes                                  |
| case-10s              | before                         | 202, `timed_out = f` (2)                                                                | lookup 21 ms, 202 after 22 ms             | `done` at +10.04 s; sign 5 ms, task 10 006 ms                                          | yes                                  |
| case-40s              | before                         | 202, `timed_out = f` (3)                                                                | lookup 22 ms, 202 after 23 ms             | `done` at +40.05 s; sign 7 ms, task 40 008 ms                                          | yes                                  |
| case-60s              | before                         | 202, `timed_out = f` (4)                                                                | lookup 45 ms, 202 after 48 ms             | `done` at +60.11 s; sign 5 ms, task 60 007 ms                                          | yes                                  |
| case-warm-late-upload | 2 s after the psql start       | 202, `timed_out = f` (5)                                                                | lookup 19 ms, 202 after 20 ms             | `done` at +11.56 s; **sign 1533 ms** (retried until the upload landed), task 11 535 ms | yes                                  |
| control-slow-lookup   | before, `delayLookupMs = 2500` | **no status, `timed_out = t`** (6): `Timeout of 2000 ms reached. Total time: 2000.2 ms` | lookup 69 ms after the staged 2.5 s delay | `done` at +12.7 s                                                                      | yes: the gate caught a slow response |

`+N s` is the time from the `requested` row to the `done` row, both under the same marker. Every 202 arrived well under 2000 ms: `timed_out = f` with the limit set explicitly to 2000 ms is the evidence. `net._http_response` has no duration column, so the probe's own `respondedAfterMs` is the measured figure.

## Observations

- The background task keeps running after pg_net has its response. The 60 s case finished 60 s after a 48 ms response, and the runtime's 150 s wall clock was never approached.
- The warm delayed-upload case reproduces the kickoff race: the object landed after the function was already signing. `signSourceWithRetry` absorbed it, at 1533 ms, which is about two retries of 750 ms. Inside `waitUntil` that retry no longer counts against the trigger window, which is the point of review F1.
- **For Phase 3:** in the slow-lookup control the function still answered, after the 2000 ms limit, and its task still ran. A request that pg_net has abandoned is not cancelled on the function side. The 1500 ms abort on the real lookup is therefore what keeps `/start` under the target; pg_net's timeout only reports the miss.

## Limits

- This is the **local** edge runtime (1.74.2). The hosted runtime and the hosted pg_net default are not exercised; the delivery change verifies `waitUntil` on hosted Supabase (plan, What We're NOT Doing).
- The fake provider is a sleep. Network I/O inside the task was limited to the Storage signing call and the PostgREST insert.

## Cleanup

After the record was written, the following were run against the local stack:

- `delete from public.jobs where source_path like 'probe/%'`
- `drop table public.waituntil_probe_log`
- the `probe/` objects were removed from the `photos` bucket.

`supabase/functions/waituntil-probe/` and its `config.toml` entry were deleted in the phase commit.
