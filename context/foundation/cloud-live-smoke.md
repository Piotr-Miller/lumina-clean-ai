# Cloud Live Smoke (manual)

The **live** Cloud-AI path — real Replicate, real cold boot, real provider
signature — is deliberately **not** a PR gate. The PR-gated `e2e` job stubs the
pipeline (a self-signed `/callback`, no token), so it structurally cannot catch
the **config-only** failure class that has burned this project before:

- **F1 — wrong provider signing secret.** A self-signing harness signs and
  verifies with the same `.env` value, so it passes with _any_ secret. In prod,
  Replicate signs with its **real** account secret; a mismatch → every callback
  fails verification (treated as ignore) → the row stalls in `processing` with
  no surfaced error, while the cost-incurring prediction succeeded provider-side.
  (lessons.md: "A self-signing local webhook harness can't catch a wrong
  provider signing secret".)
- **F2 — missing `EDGE_FUNCTION_URL`.** In the hosted Edge runtime the
  auto-injected `SUPABASE_URL` is **not** the public https URL, so deriving the
  callback URL from it yields a non-https URL and the webhook guard silently
  takes the no-webhook branch → Replicate never calls back → the row stalls.
  (lessons.md: "Hosted Supabase Edge Functions: the auto-injected `SUPABASE_URL`
  is NOT the public https URL".)

This smoke is the gate for that class. Run it **before/after any
pipeline-config change** (signing secret rotation, function redeploy, project
repoint) and at flip-ON. It is maintainer-driven and out-of-band — schedule it
or walk it manually; do not wire it into CI.

> ⚠️ **`E2E_ALLOWED_OUTPUT_ORIGIN` is a local/CI-only stub seam — NEVER set it in
> production.** It widens the Edge Function's SSRF output-fetch allowlist
> (`supabase/functions/enhance/index.ts`, `isAllowedOutputUrl`) to an extra
> non-https origin. It is default-off and verified so (plan Phase 1, criterion
> 1.5). Prod Worker/Edge secrets must not carry it.
>
> ⚠️ **`E2E_OPENAI_BASE_URL` is the same class of seam — NEVER set it in
> production.** It redirects the Sunburst provider's OpenAI call, with the real
> `OPENAI_API_KEY`, from `api.openai.com` to a local stub. The provider accepts
> only an `http:` origin on `localhost`, `127.0.0.1`, `::1` or
> `host.docker.internal` and fails the job pre-claim otherwise
> (`supabase/functions/enhance/openai-images.ts`, `resolveOpenAiBaseUrl`), but
> the seam exists for local/CI stubs alone.

## What "pass" means

A real signed-in submit of a night JPG goes `queued → processing → succeeded`
and the before/after slider renders via Realtime **without a refresh**, against
the **real** Replicate model — and the two F-checks below are green.

## Procedure

The [archived runbook](../archive/2026-06-07-cloud-flip-on-revalidation/local-runbook.md)
describes the tunnel, function environment, and warm-run caveat. Use the Vault
and admission setup below with current migrations.

### Against a local live-Replicate stack

1. Stand up an isolated local stack and use the archived runbook's **Phase 3
   additions** for the `cloudflared` tunnel and `REPLICATE_API_TOKEN`. Set
   `EDGE_FUNCTION_URL` in `supabase/functions/.env` and `edge_function_url` in
   local Vault to the current tunnel endpoint. Match the local Vault
   `db_webhook_secret` to `DB_WEBHOOK_SECRET` and re-serve the function. The
   tunnel URL changes each session. [Local Vault entries](../../supabase/migrations/20260608120000_jobs_webhook_vault.sql#L11-L19)
2. **Prepare the local admission policy.** Leave `CLOUD_DAILY_CAP` unset in the
   local app. A fresh migration seeds the database pause on with caps of 3
   jobs per day and 90 per month. On this isolated local stack, clear the
   pause and verify room for two submissions, one cold and one warm, under
   the global policy and the active Bread path:

   ```bash
   npx supabase db query --local "update public.cloud_settings set paused = false where id"
   npx supabase db query --local "select paused, global_daily_cap, global_monthly_cap, public.read_cloud_usage() as usage from public.cloud_settings where id"
   ```

   If the stack already has usage or edited caps, compare the daily and
   monthly totals with the policy in `/admin/cloud` before submitting.
   Restore the local pause after the smoke.

3. **F1 check — use Replicate's REAL signing secret, not the local test value.**
   Fetch it and set it as the served secret:
   ```
   curl -s -H "Authorization: Bearer $REPLICATE_API_TOKEN" \
     https://api.replicate.com/v1/webhooks/default/secret
   # → { "key": "whsec_…" }   ← put this exact value in supabase/functions/.env
   #   (REPLICATE_WEBHOOK_SIGNING_SECRET), then RESTART `functions serve`
   #   (secrets are read at startup).
   ```
   Without this you are still self-signing — the smoke would pass with a wrong
   secret, defeating its purpose.
4. Submit a JPG via the UI (sign in → Cloud AI → Process). Watch
   `queued → processing → succeeded` via Realtime; the slider must render with no
   refresh.
5. **F2 check — confirm the webhook is actually on the prediction** (not just
   that a prediction was created):
   ```
   curl -s -H "Authorization: Bearer $REPLICATE_API_TOKEN" \
     https://api.replicate.com/v1/predictions/<prediction_id> | jq '.webhook'
   # → must be the https EDGE_FUNCTION_URL/callback…  (NOT null / NONE)
   ```
   `webhook: null` means `EDGE_FUNCTION_URL` wasn't honored — the callback will
   never arrive and the row will stall. Get `<prediction_id>` from the
   `functions serve` logs or the `jobs.replicate_prediction_id` column.
6. **Test WARM, not just cold** (archived runbook + lessons.md
   "insert-webhook-outraces-upload"): submit a **second** time while the function
   is warm — `/start` runs in ~80ms and can beat the client's source PUT; the
   bounded source-sign retry must absorb it. A cold-only pass hides this.

### Against production

Same two checks, against the deployed function:

- **F1:** the deployed `REPLICATE_WEBHOOK_SIGNING_SECRET`
  (`supabase secrets set` on the prod project) must equal Replicate's real
  account secret (step 2 above). On flip-ON this was the actual gap (a stale
  `whsec_Mf…` local-test value vs Replicate's `whsec_40…`).
- **F2:** `EDGE_FUNCTION_URL` must be set explicitly to the public https
  function URL on the prod project (do **not** rely on the in-function
  `SUPABASE_URL`). Verify `webhook` is present on a real prod prediction.
- Also confirm the **deployed Worker actually talks to the intended Supabase
  project** — Worker runtime secrets don't auto-repoint when a new project
  appears (lessons.md: "A new prod Supabase project does NOT repoint the deployed
  Worker"). Cheapest check: `curl` a server-rendered page and grep the served
  HTML/JS for the `*.supabase.co` ref.

### Sunburst (sync path)

The `sunburst` path (provider `openai`, change `gpt-image-26-sunburst-delivery`)
has no webhook: `/start` answers 202 and runs download → claim → one
`/v1/images/edits` call → store inside `waitUntil`, so F1 and F2 do not apply.
Its config-only failures are a missing or wrong `OPENAI_API_KEY`, a
`waitUntil` task the hosted runtime kills before it completes (150 s wall clock
per worker, 120 s OpenAI abort), and an OpenAI spend limit
(`production-config.md` §8). The PR-gated spec
`tests/e2e/sunburst-generative-edit.spec.ts` covers the path against a stub
only. Run these against production, as a maintainer in `ADMIN_USER_IDS`, with
`sunburst` enabled and active in `/admin/cloud` and both pauses left on (env
`CLOUD_DAILY_CAP=0`, DB `paused`); record each in the change's
`evaluations/pilot.md`:

- **(a) Hosted `waitUntil` completes.** A maintainer job gets 202 from `/start`
  and reaches `succeeded`; the Edge log shows the background task finishing
  and the provider's usage line (request size, tokens, cost). Record the
  worker's CPU time for the largest output if the platform exposes it (the
  2 s per-worker CPU limit; the base64 decode runs a JS byte loop); if it
  does not, say so in the record. The 2026-12-05 pilot could not read it.
- **(b) The result opens in the app** as the owner: the slider renders without a
  refresh, with the original visible and the altered-content warning beside
  Download.
- **(c) The pause holds for everyone else.** A non-admin account gets 503
  `cloud_paused`.
- **(d) A provider failure counts.** Set an invalid `OPENAI_API_KEY` value
  briefly (OpenAI answers 401, unbilled): the job fails and counts in
  `public.read_cloud_usage()`. Restore the real key straight after and confirm
  with `npx supabase secrets list`.
- **(e) The estimate holds at the largest size.** A 16:9 photo at the maximum
  request area costs at most $0.21 by its usage line.

### MAXIM (async path)

The `maxim` path (provider `replicate-maxim`, change `maxim-cloud-path`) runs
the same Replicate pipeline as Bread: signed upload → DB webhook → `/start` →
prediction with a webhook → `/callback` → Realtime. **F1 and F2 apply
unchanged**, with the same secrets. What differs from Bread:

- **Model input.** One prediction pinned to MAXIM's version with
  `{model: "Image Denoising", image: <signed URL>}`, no Bread parameters
  (`src/lib/services/maxim.ts`).
- **Upload.** The browser redraws every photo to an EXIF-free PNG whose long
  edge is at most 1536 px before create-job; the original bytes never leave.
- **Watchdog.** The client waits 600 s from the first `processing` event, not
  300 s: a cold call measured 460 s end to end.
- **Result.** The browser applies Local Auto's gamma to MAXIM's PNG and shows a
  JPEG; the brightness slider re-tunes it with no request. No chroma post-pass.

The PR-gated spec `tests/e2e/maxim-denoise-path.spec.ts` covers the path against
a stub only. The first hosted smoke (cold, warm and a mid-processing Start over,
as a maintainer under the DB pause, 2026-12-23) is recorded in
`context/changes/maxim-cloud-path/evaluations/rollout.md`. Do not run MAXIM for
users before Replicate signs a DPA (`production-config.md` §7 "MAXIM path —
rollout").

**A maintainer MAXIM smoke now runs on the admin test path** (change
`cloud-admin-test-path`, once its migration is applied and its Worker deployed).
It needs no pause, and `maxim` stays disabled and inactive, so the public keeps
the active path throughout:

1. In `/admin/cloud`, set the admin test path to `maxim`.
2. Signed in as the owner (a uuid in `ADMIN_USER_IDS`), reload `/`: the Cloud AI
   panel shows MAXIM's brightness-only mode and the notice "Admin test path:
   maxim". Submit one photo — your own or one from `test-photos/licensed/`,
   never a holdout or third-party photo, since `/privacy` does not cover this
   path. Record the job id, path, `est_cost_usd` and result.
3. Signed out, or as a non-admin, the page still shows the active path with no
   notice.
4. Clear the test path in `/admin/cloud`.

The job counts toward every global cap and budget, so it can use up the public's
daily cap.

## Related

- Test plan: `context/foundation/test-plan.md` §2 R1, §5 "pre-prod / flip-ON
  smoke" gate, §6.3 (the PR-gated stub recipe this complements).
- Lessons: the four R1 rules in `context/foundation/lessons.md` (self-signing
  harness; hosted `SUPABASE_URL`; source-URL TTL vs cold boot; async
  fire-and-forget timeout backstop).
- Sunburst rollout and OpenAI cost controls: `context/foundation/production-config.md`
  §7 "Sunburst path and maintainer bypass — rollout" and §8.
- Archived live-run mechanics:
  `context/archive/2026-06-07-cloud-flip-on-revalidation/local-runbook.md`.
