# Production Configuration & Manual Setup Record

Durable inventory of all **external / dashboard configuration** for LuminaClean
production — the things that live in Cloudflare, Supabase, Resend, GitHub, and Google,
**not** in the codebase. Keep this updated when prod config changes.

> ⚠️ **These are runtime prerequisites for the MVP, not after-the-fact notes.** The
> deployed Worker serves, but without this external configuration the production **MVP**
> does **not** function — auth redirects, email (sign-up confirmation + password reset),
> the branded domain/TLS, and CI deploy all depend on it. A fresh clone of the repo is
> **not** enough to run the prod MVP; this file is the missing half. Treat it as required
> reading before touching or re-provisioning production.

> **No secret values here.** Only names, locations, and non-sensitive identifiers
> (refs, account IDs, hostnames, URLs). Actual keys/tokens/passwords live in their
> respective vaults (Worker secrets, Supabase secrets, GitHub secrets, Resend, a
> password manager) — never in the repo.

> **Companion:** [`manual-setup-runbook.md`](./manual-setup-runbook.md) is the _procedure_
> (ordered "do this, then this" wire-up actions per service). This file is the _state record_
> (the concrete refs/IDs and what's currently set). Use them together.

Last updated: **2026-12-05**.

---

## 1. Domain & Cloudflare

- **Domain:** `luminacleanai.com` — registered at **Cloudflare Registrar** 2026-06-06; DNS managed in Cloudflare. Exact brand match for "LuminaClean AI".
- **Cloudflare account ID:** `9b645f82fe0122394111985d936e5844`
- **Worker:** `lumina-clean-ai`
  - **Custom domain:** `luminacleanai.com` (root) — attached 2026-06-06, Cloudflare auto-created proxied DNS + TLS. `www` **not yet** attached (optional).
  - **workers.dev alias:** ~~`lumina-clean-ai.pmiller-software.workers.dev`~~ — **DISABLED 2026-08-07** (issue #14 closed, PR #113): `workers_dev: false` + `preview_urls: false` in `wrangler.jsonc` (config-as-code — reapplied on every deploy). Trigger: GSC "Alternate page with proper canonical tag" (the alias served a full site duplicate). Plain-HTTP additionally 301s to HTTPS in `src/middleware.ts`. Live-verified: https 200 / http→301 / workers.dev 404.
  - **Bindings:** `SESSION` (KV namespace), `IMAGES` (Images), `ASSETS` (static `./dist`). `observability.enabled = true`. Config in `wrangler.jsonc`.
- **DNS records** (added by Resend "Auto configure", DNS-only):
  | Host                        | Type      | Purpose              | Value (summary)                                                          |
  | --------------------------- | --------- | -------------------- | ------------------------------------------------------------------------ |
  | `send`                      | TXT       | SPF                  | `v=spf1 include:amazonses.com ~all`                                      |
  | `resend._domainkey`         | TXT       | DKIM                 | `p=MIGf…` (Resend/SES key)                                               |
  | `send`                      | MX        | bounce/return-path   | `10 feedback-smtp.eu-west-1.amazonses.com`                               |
  | `_dmarc`                    | TXT       | DMARC                | **not set** — optional, add `v=DMARC1; p=none;` later for deliverability |
  | `luminacleanai.com` / `www` | (managed) | Worker custom domain | proxied → Worker `lumina-clean-ai`                                       |

## 2. Supabase — environments

Two separate projects (same org `cqbfrshdnawpivbapygc`). The deployed app uses **prod only**.

### Prod — `luminaclean-prod`

- **Ref:** `tebdkqpgjjypdethpezo` · **Region:** eu-west-3 · URL `https://tebdkqpgjjypdethpezo.supabase.co`
- **Auth → URL config:** Site URL `https://luminacleanai.com`; Redirect URLs `https://luminacleanai.com/**`
- **Auth email:** **custom SMTP via Resend** (see §3). Recovery template = contents of `supabase/templates/recovery.html` pasted into the **Reset Password** template (editing unlocked once custom SMTP was set).
- **Edge Function `enhance`:** ACTIVE, v1, `verify_jwt = false` (id `e0ab0a25`).
- **Worker runtime secrets** (set via `wrangler secret put`, names only):
  `CLOUD_PIPELINE_ENABLED=true`, `CLOUD_DAILY_CAP=0` (**kill-switch since 2026-10-28T20:33:24Z** — Cloud AI paused until S-19 confirms quality; see `context/archive/2026-09-28-cloud-model-comparison/change.md` § Production pause. Was `3` from the 2026-06-08 flip-ON, D.1; `false`/`0` before), `SUPABASE_URL`, `SUPABASE_KEY` (publishable `sb_publishable_…`), `SUPABASE_SERVICE_ROLE_KEY`.
  - ⚠️ **`SUPABASE_URL`/`KEY`/`SERVICE_ROLE_KEY` MUST point to `tebdkqpgjjypdethpezo` (prod).** They were initially set in May against the dev project (before prod existed), and the deployed app silently used **dev** until they were **repointed to prod on 2026-06-06**. Build-time `SUPABASE_URL`/`KEY` (GitHub/CI) are separate and do NOT drive runtime. **Verify:** `curl https://luminacleanai.com/ | grep -o '[a-z]\{20\}\.supabase\.co'` must show `tebdkqpgjjypdethpezo`. See `lessons.md` ("A new prod Supabase project does NOT repoint the deployed Worker").
- **Edge Function secrets (SET 2026-06-08, flip-ON / D.1):** `CLOUD_PIPELINE_ENABLED=true`, `DB_WEBHOOK_SECRET`, `REPLICATE_API_TOKEN`, `REPLICATE_WEBHOOK_SIGNING_SECRET` (= Replicate's **real account** default webhook secret from `GET /v1/webhooks/default/secret`, NOT the local-test value — D.1 finding F1), and **`EDGE_FUNCTION_URL=https://tebdkqpgjjypdethpezo.supabase.co/functions/v1/enhance`** (REQUIRED **as policy**: at D.1 the in-function auto-injected `SUPABASE_URL` was not the public https URL, so without this explicit override `/start` created predictions with no webhook → jobs stalled — D.1 finding F2. On 2026-08-31 the derivation was observed producing a **valid** https callback with the override absent; why it differs from D.1 is unknown, so the override stays required rather than being treated as redundant — see the sub-bullet below). **Since `edge-function-url-hardening` (2026-08-19) this is enforced in code**: `/start` refuses to create a webhook-less prediction and fails the job with a message naming the missing secret, instead of stalling silently. Do NOT set `ALLOW_WEBHOOKLESS_PREDICTION` in production — it restores the old silent-stall behaviour (local/CI-only seam, same class as `E2E_ALLOWED_OUTPUT_ORIGIN`).
  - ⚠️ **Found MISSING and re-set on 2026-08-31** (S-16 Phase 5 pre-flight). `supabase secrets list` showed no `EDGE_FUNCTION_URL` at all, though D.1 had set it at flip-ON. Production nevertheless worked without it: both smoke jobs that day created predictions whose https callback verified, so the `SUPABASE_URL` derivation currently yields a public URL in the hosted runtime. **Why it disappeared is unknown** — a function deploy does not clear custom secrets (every other custom secret kept its June date through the 2026-08-30 deploy), so do not assume the 2026-08-30 deploy did it. Re-set the same day at `10:55:31Z` to the D.1 value as defence in depth. The load-bearing protection is `assertHttpsCallback`, not this secret. **Verified live the same day:** job `06ce207c-59e8-4e1d-9312-8eee2f1530ff` succeeded at 11:07:28Z with the secret set, which matters because setting it _activates_ `toPublicStorageUrl` — a code path that was inert in prod while the secret was missing (`if (!fnUrl) return signedUrl`). Replicate fetched the source through the rewritten signed URL, so the origin swap is an identity in prod, observed rather than reasoned. **The lesson is not "the override is optional" — it is that its presence must be CHECKED, not assumed**, which is why this row now names a verification command: `npx supabase secrets list` must list `EDGE_FUNCTION_URL`.
- **`OPENAI_API_KEY` (Edge Function secret, change `gpt-image-26-sunburst-delivery`) — SET 2026-12-05** by the owner (rollout step 3; briefly replaced by an invalid value for hosted check (d) and restored the same evening). **Verify:** `npx supabase secrets list` must list `OPENAI_API_KEY`. The `openai` provider behind the `sunburst` path reads it in its pre-claim `prepare`; a missing key fails the job before the claim, so the slot is freed. The value is the Restricted key of §8, typed by the owner with `npx supabase secrets set OPENAI_API_KEY=…` (rollout step 3 in §7 "Sunburst path and maintainer bypass — rollout"). **Never set `E2E_OPENAI_BASE_URL` here** — it is a local/CI stub seam, same class as `E2E_ALLOWED_OUTPUT_ORIGIN`, and would redirect the call, with the real key, away from `api.openai.com`.
- **DB-webhook secret/URL:** moved off custom GUCs (hosted denies `ALTER DATABASE SET app.settings.*`) to **Supabase Vault** via migration `20260608120000_jobs_webhook_vault.sql`. Prod Vault holds `edge_function_url` + `db_webhook_secret` (set 2026-06-08). See `deferred-2.4-db-webhook-settings.md` + `cloud-flip-on-revalidation/results.md`.
- **Retention reaper (`pg_cron`, change `retention-reaper`):** migration `20260614130000_reaper_schedule.sql` schedules an hourly `cron.job` `reaper-hourly` that POSTs the `enhance` `/reap` route. **Zero new prod config** — the tick reuses the SAME `edge_function_url` + `db_webhook_secret` Vault entries above (no new secret). **One-time prod step:** `pg_cron` must be enabled (Dashboard → Integrations → Cron, or the migration's `create extension` if the migration role may create it); the migration self-skips with a NOTICE where `pg_cron` is unavailable. **Verify** the schedule (`select * from cron.job where jobname='reaper-hourly'`) and that the first tick lands (`select * from cron.job_run_details order by start_time desc limit 5`). **Applied + verified live 2026-06-15:** both reaper migrations applied to prod (via Supabase MCP, recorded in `schema_migrations` under the exact repo versions), `pg_cron` enabled, `reaper-hourly` scheduled, and the hourly tick confirmed healthy — every run `succeeded` and `/reap` returns `200 {"swept":0}` (`net._http_response`), 0 lingering `source.*` >23h. Both reaper functions are anon-locked.

### Dev — `luminaclean-dev` (renamed from `lumina-clean-ai` on 2026-06-06)

- **Ref:** `gwaviaozehxmyjjcioxy` · **Region:** eu-central-2
- **Auth → URL config:** Site URL `http://localhost:4321`; Redirect URLs `http://localhost:4321/**`, `http://127.0.0.1:4321/**`, `http://127.0.0.1:8787/**`
- **Vestigial / paused-by-design (verified 2026-06-15).** Nothing in the current workflow depends on this remote project: local dev + tests run against the **local Docker Supabase** (`npx supabase start`; `.dev.vars` → `SUPABASE_URL=http://127.0.0.1:54321`), CI `integration`/`e2e` boot an **ephemeral local Supabase**, and the deployed app + CI build/deploy use **prod** (`tebdkqpgjjypdethpezo`). The only live references to this ref are documentation (here + `lessons.md`). It's the original pre-prod project (renamed from `lumina-clean-ai`), superseded by prod.
- **Free-tier auto-pause is harmless here.** Supabase pauses free projects after 7 days idle (mail received 2026-06-15). Leave it paused, or delete it (data downloadable for 90 days first) to cut the noise — do **not** upgrade to Pro just to keep an unused dev project awake. If a remote dev/staging is ever needed, unpause on-demand (≤90 days) rather than always-on. **Prod won't auto-pause:** the hourly retention reaper (`pg_cron reaper-hourly`) plus live traffic keep it active.

## 3. Resend (transactional / auth email)

- **Domain:** `luminacleanai.com` — **Verified** (Auto configure via Cloudflare). Sending region **eu-west-1**.
- **API key:** name `supabase-smtp` (value stored in Supabase prod SMTP config; not here).
- **SMTP settings** (used by Supabase prod custom SMTP):
  - Host `smtp.resend.com` · Port `465` · Username `resend` · Password = the Resend API key
  - From `no-reply@luminacleanai.com` · Sender name `LuminaClean AI`
- **Logs:** Resend → Emails (delivery/bounce status) for debugging.
- Default Supabase auth rate limit after custom SMTP (~30/h) — adjust in Auth → Rate Limits if needed.

## 4. GitHub repo secrets (CI deploy — `Piotr-Miller/lumina-clean-ai`)

Names only (Settings → Secrets and variables → Actions):
`CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` (`9b645f82fe0122394111985d936e5844`),
`SUPABASE_ACCESS_TOKEN` (Supabase PAT, named `luminaclean-prod`, expires **2026-07-05** — rotate before),
`SUPABASE_PROJECT_REF` (`tebdkqpgjjypdethpezo`), `SUPABASE_URL`, `SUPABASE_KEY`.

## 5. Google Safe Browsing / Search Console

- `luminacleanai.com` flagged **"Deceptive pages"** (social engineering) on first login — assessed **false positive** (new domain + login form; Search Console listed **no sample URLs**).
- Domain **verified in Google Search Console** (DNS TXT). Review requested 2026-06-06; **PASSED 2026-06-07** — Google confirmed the site no longer contains links to harmful sites or downloads and is **removing the user-visible warnings** (propagates over a few hours, browsers clear within ~72h). The "Deceptive pages" flag was a confirmed **false positive**, now cleared.

## 6. Local dev environment

- Node via **fnm**; PowerShell profile now auto-activates it (`fnm env --use-on-cd`). Project Node pinned by `.nvmrc` (24.x — switched from 22.x in PR #107).
- `wrangler` `4.118.0` (devDependency — bumped from 4.98.0 in PR #106).

---

## 7. Replicate — cost controls & spend ceiling

**Verified 2026-08-26** (account billing page, read-only; change `atomic-cloud-daily-cap`). Recorded here because S-05 named a "provider billing alert" as the daily cap's operational backstop and nothing in this file has ever described one.

**There is no self-service spend limit or billing alert on Replicate, and there was none when S-05 named it.** The monthly spend limit was deprecated on **2025-07-01** — _"The ability to set a monthly spend limit on your account has been deprecated"_ ([changelog](https://replicate.com/changelog/2025-07-01-set-a-monthly-spend-limit)) — eleven months before S-05 (2026-06) recorded it as the backstop. It survives only as a support request. The billing page carries no limit/budget/alert/threshold control of any kind, and the docs describe no low-balance notification. **Do not go looking for this alert again; it does not exist as a self-service feature.**

**What actually bounds spend — observed state 2026-08-26:**

| Signal              | Value                                                                |
| ------------------- | -------------------------------------------------------------------- |
| Billing mode        | **Prepaid credit**                                                   |
| Credit remaining    | **$19.77**                                                           |
| **Auto-reload**     | **DISABLED** ← this is what makes the bound real                     |
| Outstanding balance | $0.00                                                                |
| Usage this month    | $0.00 (4 cap-counted jobs in Aug; rounds to zero at cent resolution) |

Prepaid credit with auto-reload off is a **hard ceiling, and a stronger control than the alert S-05 wanted** — it stops work rather than reporting after the fact: _"As soon as your balance hits zero, we will prevent any new work from starting and shut down any infrastructure we're running for you"_ ([prepaid credit docs](https://replicate.com/docs/topics/billing/prepaid-credit)). A single prediction may slightly overshoot the balance and is charged at month end, so the ceiling is hard but not cent-exact.

**Verify** (no CLI — this is console-only): https://replicate.com/account/billing → confirm **Credit remaining** and that **Manage auto-reload** still reads disabled.

**Four limits of this backstop — it does not make the daily cap correct:**

1. It bounds **total lifetime spend**, not per-day overrun. FR-014 promises that an over-cap request is _rejected_; a ceiling on the eventual bill is not that promise.
2. It is **incidental, not designed**. Auto-reload-off is the default state; nothing ties it to the cap contract, and no one chose it as a cost control.
3. It **fails silently**. There are no documented low-balance emails, so exhaustion surfaces to users as failed cloud jobs, not to the operator as a warning.
4. It is **one click from gone** — "Add credit" or enabling auto-reload removes it, with nothing in the repo connecting that action to FR-014.

Treat prepaid credit as defence in depth. The application enforces its admission limits in `public.admit_cloud_job`, a guarded database write that holds a transaction-scoped advisory lock across count-and-insert. The August deployment record below describes the original S-16 boolean RPC and its global daily job cap. The [December rollout](#cloud-ai-caps-in-the-database--owner-admin-panel--rollout-change-cloud-ai-paths-admin) covers the text-returning RPC, which enforces global and per-path daily and monthly limits on counted jobs and estimated USD.

**Applied to `luminaclean-prod` on 2026-08-29** (S-16 `atomic-cloud-daily-cap`, #191)
via `npx supabase db push --linked`, **before PR #198 merged on 2026-08-30**. Migration
`20260828120000_atomic_cloud_daily_cap.sql`; prod migration history now 11/11 in parity
with `supabase/migrations/`, recorded under the file's own version.

Order matters: CI deploys the Worker and the Edge Function on merge to master but **not**
migrations. The function is additive and inert until the new Worker calls it, so applying
first is safe; merging first would 500 every cloud submission (the S-11 failure mode).

PR #198 merged on 2026-08-30, and its master `deploy` job completed successfully
at 20:59:41Z. The Worker carrying the RPC call went live then, and the Phase 5
production smoke **passed on 2026-08-31** — recorded below. Only the archive and
the closure of #191 remain.

Verification run immediately after apply (read-only, against prod):

| Check                                                      | Result                                                                                                                               |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Function signature                                         | `admit_cloud_job(uuid,uuid,text,double precision,double precision,integer)`                                                          |
| `prosecdef`                                                | `false` — SECURITY INVOKER, not DEFINER                                                                                              |
| `proconfig`                                                | `search_path=""`                                                                                                                     |
| EXECUTE — `PUBLIC`                                         | `false` (checked explicitly; `anon`/`authenticated` inherit from it)                                                                 |
| EXECUTE — `anon`, `authenticated`                          | `false`, `false`                                                                                                                     |
| EXECUTE — `service_role`                                   | `true`                                                                                                                               |
| Raw ACL                                                    | `{postgres=X/postgres,service_role=X/postgres}` — no `PUBLIC` entry                                                                  |
| Partial index `jobs_billable_created_at_idx`               | present; predicate `(status <> 'failed') OR (replicate_prediction_id IS NOT NULL)` — the complement of the count's exclusion         |
| `service_role` on `public.jobs` (the INVOKER precondition) | INSERT `true`, SELECT `true`, `rolbypassrls = true`; `authenticated` INSERT `false`, `anon` INSERT `false`; RLS enabled on the table |
| INSERT target columns present + typed                      | `id:uuid`, `user_id:uuid`, `status:USER-DEFINED`, `source_path:text`, `gamma:double precision`, `strength:double precision`          |

Baseline before the push confirmed the function, its ACL, and the index were all absent,
and that prod's `jobs` table carried every column the signature and predicate need.

The index predicate in that table is the **2026-08-29 read-back**, kept as recorded. Change
`cloud-ai-provider-seam` re-creates the index, `admit_cloud_job` and `read_cloud_usage` with the
three-clause counted-job predicate `status <> 'failed' or provider_called_at is not null or
replicate_prediction_id is not null`; the prediction id is no longer the marker. Rollout and
read-back: [Provider seam marker — rollout](#provider-seam-marker--rollout-change-cloud-ai-provider-seam) below.

The last two rows matter because the function is `SECURITY INVOKER`: it can only write
because `service_role` **independently** holds INSERT/SELECT on `public.jobs` — the
reason `SECURITY DEFINER` was dropped in Phase 1. That grant is not implied by a
successful `CREATE FUNCTION`, and this project has already been bitten by prod/local
grant divergence (`20260804212000_explicit_service_role_grants_on_jobs.sql` exists
because CLI 2.111+ stopped seeding those grants). plpgsql also compiles statement
bodies lazily, so creation alone does not prove the INSERT resolves against prod's
schema — hence the explicit column/type row. At the pre-merge verification point,
nothing had yet **executed** the function in production. The Worker carrying the RPC
is now deployed; Phase 5 owns the first recorded post-deploy execution and smoke.

**Phase 5 production smoke — PASSED 2026-08-31** (S-16 `atomic-cloud-daily-cap`, #191), run
against `luminaclean-prod` after PR #198's deploy. Baseline immediately before it: **0 billable
rows** for the UTC day and the last job of any kind dated 2026-08-20 — so nothing had yet
exercised the deployed RPC path, exactly as the pre-merge note above states.

| Step                      | Evidence                                                                                                                                                                                                                                                |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 5.1 — one real cloud job  | `3d19146a-8b06-49f2-92a1-65a6c89ceacd`: `queued → processing → succeeded` in **258.3 s** (10:16:42Z → 10:21:01Z, cold boot). `result.png` present in storage, `source.jpg` **deleted**; before/after slider rendered via Realtime **without a refresh** |
| 5.2 — `CLOUD_DAILY_CAP=0` | HTTP **429** with the unchanged body `{"error":{"code":"daily_cap_reached","message":"The daily Cloud AI limit has been reached. Please try again tomorrow."}}`, and **no row inserted** — the day's count stayed at 1                                  |
| 5.2 — cap restored to `3` | `190832de-0f89-4b2c-9250-7b15ca081082`: `succeeded` in **134.9 s** (warm). `result.png` present, `source.jpg` deleted. The kill-switch is reversible, not one-way                                                                                       |

The 5.2 row records the cap-0 contract **as of 2026-08-31**. Since change `cloud-pause-message`
(2026-10-28), `CLOUD_DAILY_CAP=0` returns HTTP **503** `cloud_paused` ("Cloud AI is temporarily
unavailable due to maintenance…") before any database work; `daily_cap_reached` (429) is now
returned only for a cap above 0.

**What this proves, and what it does not.** It proves the deployed admission path runs through
the guarded write — both rows were admitted by `admit_cloud_job`, the **first executions of that
function in production** — and that the 429 contract and its user-facing copy are unchanged. It
does **not** prove the race-closing property. At `cap = 0` the handler rejects on the
non-authoritative fast path in `cloud-create-job.handler.ts` _before_ `createPhotoJob` is
reached, so the kill-switch leg never calls the RPC at all; and the guarded write's _decline_
path only fires when the fast path admits and the locked count then finds the cap full, which
needs genuine concurrency and cannot be staged in production on purpose. Atomicity is proven by
the integration fan-out oracle instead — 8 concurrent `admit_cloud_job` calls at `cap - 1`
yielding exactly one `true` and exactly one row (`tests/jobs.rls.test.ts`, "FR-014 concurrent
admission (guarded write under fan-out)"). Record it that way; a smoke that never reached the
RPC is not evidence that the RPC declines.

### Cloud AI caps in the database + owner admin panel — rollout (change `cloud-ai-paths-admin`)

Two migrations change admission: `20261127120000_cloud_paths_and_db_caps.sql` (policy tables,
`jobs.path_id` + `jobs.est_cost_usd`, and `admit_cloud_job` **dropped and re-created** with a
text return and two more arguments) and `20261203113101_cloud_policy_revisions.sql` (a revision
column on both policy tables and a revision-checked `update_cloud_path`). The seed leaves
`cloud_settings.paused = true`, daily cap 3, monthly cap 90 and no budgets, so applying them can
never unpause Cloud. **Applied to `luminaclean-prod` on 2026-12-03** via `npx supabase db push --linked` (both
migrations; dry run listed only these two), after `CLOUD_DAILY_CAP=0` was re-put on the Worker
(version `d48aea8a`, 100% of traffic) and before the PR merged. Read back after the push:
`paused = true`, caps 3 / 90, no budgets, `bread` enabled and active, and only the text-returning
`admit_cloud_job` signature present.

Order — the deployed Worker calls the OLD `admit_cloud_job` signature until it is redeployed:

1. **Establish the pause on the live Worker.** In the Cloudflare account in §1, run
   `npx wrangler secret put CLOUD_DAILY_CAP --name lumina-clean-ai` and enter `0`. Verify with
   `npx wrangler deployments status --name lumina-clean-ai` that the version created by the
   secret update serves 100% of traffic. With env `0`, create-job answers 503 `cloud_paused`
   before calling the RPC. [Cloudflare Worker secrets](https://developers.cloudflare.com/workers/configuration/secrets/)
2. **Verify the linked Supabase project and apply both migrations before merging.** The checkout
   must be linked to `luminaclean-prod` (ref `tebdkqpgjjypdethpezo`, §2). Run
   `npx supabase db push --linked` once the Worker pause and project link are verified. CI deploys the
   Worker and the Edge Function on merge but **not** migrations; the new admin page needs the
   tables and RPCs on its first request.
3. **Merge** the PR; the `deploy` job ships the new Worker.
4. **After the deploy:** `npx wrangler secret put ADMIN_USER_IDS` with the owner's auth uuid
   (Supabase dashboard → Authentication → Users). Unset, every `/admin` and `/api/admin` route
   answers 404 to everyone. Then open `https://luminacleanai.com/admin/cloud` signed in and check
   that it shows the env-pause banner.
5. **Keep env `0` throughout.** Unpausing later is two deliberate acts: clear the DB pause in the
   panel **and** change or unset `CLOUD_DAILY_CAP` (unset → the DB caps rule; positive → a ceiling
   on the global daily cap).

⚠️ **Never apply a migration that changes `admit_cloud_job`'s signature or return type while Cloud
is unpaused.** Between `db push` and the Worker deploy, every create-job would call a function
that no longer exists. Pause with env `0` first. **Rollback:** keep env `0`, re-create the boolean
function from `20260828120000_atomic_cloud_daily_cap.sql`, then revert the Worker; keep the new
tables and columns, which committed job history uses.

### Provider seam marker — rollout (change `cloud-ai-provider-seam`)

**Applied to `luminaclean-prod` on 2026-12-04** (18:37 UTC) via `npx supabase db push --linked`,
before the PR merged. Preflight: the owner confirmed the env-pause banner on `/admin/cloud`
(`CLOUD_DAILY_CAP=0`; Worker version `6708f9ce` serving 100%); `supabase projects list` showed
`tebdkqpgjjypdethpezo` as the linked project; the dry run listed only
`20261204120000_provider_seam_marker.sql`. `supabase migration list --linked` then showed it on
both sides. Read back with `supabase db query --linked`, as one SELECT at 18:37:51 UTC:
`bread.provider = 'replicate'`; `paused = true`; `provider_called_at is not null` present in
`pg_get_functiondef` of both `admit_cloud_job` and `read_cloud_usage`; the index is
`… WHERE ((status <> 'failed') OR (provider_called_at IS NOT NULL) OR (replicate_prediction_id IS
NOT NULL))`; 0 rows carry the marker. Old and new predicates over the fixed window (UTC day
2026-12-04, UTC month 2026-12): 0 jobs and $0 on both sides, both day and month — Cloud has been
paused since 2026-10-28, so the window is empty. The same comparison over all 36 job rows
(2026-06-06 … 2026-10-25): 30 counted and $0.0330 under both predicates. PR #387 merged on
2026-12-04 at 19:02 UTC (rebase; master head `edfbfa9`). CI run
[47404058667](https://github.com/Piotr-Miller/lumina-clean-ai/actions/runs/47404058667) passed on
that commit, and its `deploy` job
([145293577584](https://github.com/Piotr-Miller/lumina-clean-ai/actions/runs/47404058667/job/145293577584))
succeeded, shipping the Worker and the `enhance` function. Cloud stays paused.

Migration `20261204120000_provider_seam_marker.sql` adds `cloud_paths.provider` (`text not null
default 'replicate'`, CHECK `provider in ('replicate')`) and `jobs.provider_called_at`
(`timestamptz`, nullable, **no backfill**), and re-creates `admit_cloud_job`, `read_cloud_usage`
and the partial index `jobs_billable_created_at_idx` with the counted-job predicate
`status <> 'failed' or provider_called_at is not null or replicate_prediction_id is not null`.
A job counts in the UTC day and month of `jobs.created_at` (admission time), never of
`provider_called_at`: a job admitted before UTC midnight and claimed after it counts in its
admission day. The new Edge Function sets `provider_called_at` in the same UPDATE that claims a job
(`queued → processing`), immediately before the first billable provider call. A claimed job that
then fails therefore counts — a Bread job that fails on a Replicate 429 included — while a failure
before the claim frees its slot and estimate. The prediction-id clause keeps legacy rows counting.

It is **backward compatible**: the RPC signatures, return types, grants and lock key are
unchanged, and both new columns are defaulted or nullable, so the deployed Worker and the old
`enhance` keep working on the migrated schema. Order still matters the other way — the new
`enhance` reads `cloud_paths.provider` and writes `provider_called_at`, so the migration must be
applied **before** the merge deploys it.

1. Confirm the Worker still has `CLOUD_DAILY_CAP=0`.
2. Confirm the checkout is linked to `luminaclean-prod` (ref `tebdkqpgjjypdethpezo`, §2).
3. Run `npx supabase db push --linked --dry-run` and check that it lists only this migration; then
   run `npx supabase db push --linked`.
4. Read back: `bread.provider = 'replicate'`; the three-clause predicate in `pg_get_functiondef`
   for `admit_cloud_job` and `read_cloud_usage` and in the index definition; `paused = true`; and,
   in one SQL query over one fixed set of rows and one fixed UTC window, that the old and new
   predicates give the same counts and USD (two live `read_cloud_usage` calls are not comparable,
   because each recomputes its window).
5. Merge the PR; the `deploy` job ships the Worker and `enhance`.
6. Confirm the `deploy` job succeeded, and name its run in the dated record.

**Rollback** reverts **code only** (Worker and `enhance`) and keeps the migration. The old code
works on the new schema, and the old Edge writes the prediction id, which the retained clause
counts. Do not restore the id-only predicate: a job claimed by new code that failed without an id
would silently stop counting.

### Sunburst path and maintainer bypass — rollout (change `gpt-image-26-sunburst-delivery`)

**Applied 2026-12-05; rollout and maintainer pilot complete.** The dated record (dry run,
`db push` at 18:41:42 UTC, key, merge of #391 and its `deploy`, activation, hosted checks (a)–(e),
the 11-job attempt ledger and the verdict "continue") is
`context/archive/2026-12-04-gpt-image-26-sunburst-delivery/evaluations/pilot.md`. Do not run this
`db push` again.

> ⚠️ **Production state after the pilot (2026-12-05): `sunburst` is the ACTIVE Cloud AI path and
> `bread` is enabled but INACTIVE.** Both pauses stay on (Worker `CLOUD_DAILY_CAP=0`, DB `paused`),
> global and `sunburst` daily caps are back at 3, and only maintainers in `ADMIN_USER_IDS` can
> submit. **Lifting the pauses therefore opens Cloud AI on OpenAI, not on Bread:** every public
> submission would go to `gpt-image-2.6-sunburst` under the "Generative edit" consent. To open a
> Bread beta instead, make `bread` active in `/admin/cloud` first; to open a Sunburst beta, that is
> a separate owner decision after the pilot (`pilot.md` § Verdict).

Migration `20261205120000_sunburst_path_and_pilot_bypass.sql`:

- widens the `cloud_paths.provider` CHECK to `provider in ('replicate','openai')`;
- seeds the `sunburst` path **disabled and inactive** (`provider 'openai'`, estimate `0.2100`,
  path caps 3/day and 30/month), so applying it changes nothing a user sees;
- drops the 7-argument `admit_cloud_job` and re-creates it with a trailing
  `p_bypass_pause boolean default false`, same body, lock key and counted-job predicate. The
  flag skips the DB `paused` check and nothing else: every cap and budget still applies, and a
  missing settings row or a non-positive `p_env_cap` still returns `paused`.

**Maintainer pause bypass.** A user whose uuid is in the Worker secret `ADMIN_USER_IDS` passes
both pauses: `cloud-create-job.handler.ts` skips the `CLOUD_DAILY_CAP=0` early 503 for them (a
positive env value still caps them) and sends `p_bypass_pause: true`. Everyone else still gets
503 `cloud_paused`. So `ADMIN_USER_IDS` now grants Cloud submissions under the pause as well as
the `/admin` panel, and since change `cloud-admin-test-path` submissions on the admin test path
too (§7 "Admin test path — rollout"); keep it to the owner.

It is **backward compatible**: the new argument defaults to `false`, so the deployed Worker's
7-key call resolves to the new function, unbypassed, and the migration can be applied before
the merge with no admission window. Create-job now also sends `pathId`, which the new Worker
passes as `p_path_id`.

1. Confirm the Worker still has `CLOUD_DAILY_CAP=0` and the checkout is linked to
   `luminaclean-prod` (ref `tebdkqpgjjypdethpezo`, §2).
2. Run `npx supabase db push --linked --dry-run`; it must list only this migration. Then run
   `npx supabase db push --linked`, before the merge.
3. The owner sets `OPENAI_API_KEY` (§2, §8): `npx supabase secrets set OPENAI_API_KEY=…`.
4. Merge the PR and confirm the `deploy` job succeeded for the merge commit.
5. In `/admin/cloud`, enable and activate `sunburst`, leaving env `0` and DB `paused` unchanged.
   Then run the sync-path checks in `cloud-live-smoke.md` § "Sunburst (sync path)".

**Rollback:** deactivate `sunburst` in `/admin/cloud` (no deploy). A code revert needs no
migration: the reverted Worker's 7-key call gets the default.

### MAXIM path — rollout (change `maxim-cloud-path`)

**Applied 2026-12-23** (`db push` at 20:16:20Z, before the merge of #416). Migration
`20261222120000_maxim_path.sql` widens the `cloud_paths.provider` CHECK to three values
(`replicate-maxim` added) and seeds the `maxim` path **disabled and inactive**, so applying it
changed nothing a user sees. The path reuses Bread's Replicate secrets (`REPLICATE_API_TOKEN`,
`REPLICATE_WEBHOOK_SIGNING_SECRET`, `EDGE_FUNCTION_URL`, §2); it adds no new one.

The steps (dry run, `db push` before the merge, deploy check, secrets check, then a maintainer
smoke under the DB pause) were the change's `plan.md` Phase 8. Their dated record is
`context/changes/maxim-cloud-path/evaluations/rollout.md`; read it there rather than here.

> ⚠️ **Do not activate `maxim` for users** until Replicate signs a DPA with SCCs and `/privacy`
> names Replicate as a processor (owner decision 2026-12-06, reaffirmed 2026-12-22; `plan.md`
> Phase 9). The Phase 8 smoke ran only as a maintainer behind the DB pause, on licensed photos,
> and switched back to `sunburst`. Once the admin test path below is live, a maintainer MAXIM
> test needs neither: set the test path to `maxim` instead (`cloud-live-smoke.md` § "MAXIM
> (async path)").

**Rollback:** disable `maxim` in `/admin/cloud`. The row cannot be deleted once a job references
it (`jobs.path_id` has a foreign key).

### Admin test path — rollout (change `cloud-admin-test-path`)

**Not applied yet.** Migration `20261223120000_admin_test_path.sql` adds
`cloud_settings.admin_test_path_id` (nullable, a foreign key to `cloud_paths(id)`, null = none)
and replaces the 8-argument `admit_cloud_job` with one 9-argument function, adding
`p_allow_test_path boolean default false`. With the flag exactly `true`, a test path set and
`p_path_id` equal to it, the job is admitted on that path's row whatever its `enabled` or
`is_active`. Inside the function the flag skips nothing else: the lock and every cap and budget
(global and the test path's own) still apply, and the DB pause is still checked unless
`p_bypass_pause` is set. Create-job sends `p_allow_test_path: true` only for a user in
`ADMIN_USER_IDS`, and only their page shows the test path, with an "Admin test path" notice. The
owner sets or clears it in `/admin/cloud`.

> ⚠️ **Neither emergency stop halts test jobs.** A maintainer's real submission also carries the
> maintainer bypass (`cloud-create-job.handler.ts`): it sends `p_bypass_pause: true`, and with env
> `CLOUD_DAILY_CAP=0` it skips the early 503 and sends no env ceiling. So the DB pause and the
> kill-switch stop the public, not a maintainer on the test path. To stop test jobs, clear the test
> path in `/admin/cloud`, or remove the uuid from `ADMIN_USER_IDS`. A positive env value still caps
> them.

It is **backward compatible**: the new argument defaults to `false`, so the deployed Worker's
8-key call resolves to the new function and is never unlocked, even with a test path set. The
migration can be applied before the merge, and a code revert needs no migration.

The steps (dry run and `db push` before the merge, the merge and its `deploy`, then one MAXIM job
on a licensed photo as the owner with the test path set to `maxim`, a non-admin check, and
clearing the setting) are the change's `plan.md` Phase 5. Their dated record is
`context/archive/2026-12-23-cloud-admin-test-path/evaluations/rollout.md`.

> ⚠️ **Test jobs count toward every global cap and budget**, so a test run can use up the public's
> daily cap (owner decision 2026-12-23). `/privacy` does not cover the test path: use only the
> owner's own photos or those in `test-photos/licensed/`.

**Rollback:** clear the test path in `/admin/cloud` (no deploy).

---

## 8. OpenAI — cost controls & spend ceiling (Sunburst)

**Set up by the owner on 2026-12-04** in the OpenAI dashboard (change
`gpt-image-26-sunburst-delivery`, `change.md` second-round decisions). Console-only; there is no
CLI check.

| Control             | State as set 2026-12-04                                                                                                             |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| Project             | `lumina-prod-sunburst`                                                                                                              |
| Project spend limit | **$10.00/month, "Limit enforced"**; alerts at $5 (50%) and $10 (100%)                                                               |
| Allowed models      | only `gpt-image-2.6-sunburst`                                                                                                       |
| API key             | project-scoped **Restricted** key: Model capabilities → Images (`/v1/images`) = Request; everything else None, Moderations included |
| Org auto-reload     | **OFF** (was ON, $5 → $10, no monthly limit); balance $6.53 that day, about 80 calls at the study's ~$0.08                          |

**The ceiling is the project hard limit, not the prepaid balance.** OpenAI says a prepaid balance
is not an instantaneous cutoff — usage after $0 can show as a negative balance (help.openai.com
article 8264644, read 2026-12-04). Prepaid credit with auto-reload off is only the backstop.

**What a limit looks like to the app.** A spend or billing limit returns codes that are not rate
limits (429 `project_spend_limit_exceeded`, `organization_spend_limit_exceeded`,
`api_key_spend_limit_exceeded`; `credit_balance_exhausted`, `insufficient_quota`,
`billing_hard_limit_reached`). The provider maps them to `provider_billing_limit`, shows the user
"Cloud AI is temporarily unavailable", and sends a Sentry alert at level `error`: every Sunburst
job fails until the limit is raised. Other 429s are `provider_rate_limited`.

**Admission is still the first bound.** `cloud_paths.est_cost_usd = 0.2100` per Sunburst job
(the study's highest per-attempt bound), with path caps 3/day and 30/month — $0.63/day and
$6.30/month estimated, under the $10 project limit. Each OpenAI call writes one structured usage
line to the Edge log (request size, tokens, cost at the study's rates); there is no per-job
actual cost in the database, so read it alongside the OpenAI usage page.

**Verify:** OpenAI dashboard → project `lumina-prod-sunburst` → Limits (enforced $10) and
allowed models; organization Billing → auto-reload off.

---

## 9. Privacy requests and account deletion (change `sunburst-beta-privacy`)

The privacy notice (`/privacy`, `src/pages/privacy.astro`) names the controller (Piotr Miller, Poland) and the contact `privacy@luminacleanai.com`, and promises an answer **within 30 days**. There is no self-service deletion: the owner deletes an account by hand.

**The contact address** is a Cloudflare Email Routing rule, not a mailbox (set up 2026-12-06): zone `luminacleanai.com` → Email Routing → Routing rules, `privacy@luminacleanai.com` → _Send to an email_ → the owner's verified personal inbox; the catch-all stays disabled (Drop). DNS added by Cloudflare at the apex: MX `route1/2/3.mx.cloudflare.net`, SPF `v=spf1 include:_spf.mx.cloudflare.net ~all`, DKIM `cf2024-1._domainkey`. It does not touch Resend, which sends from `send.luminacleanai.com` with `resend._domainkey`. A test message from an outside account arrived on 2026-12-06. If the rule is ever deleted, the address the notice publishes silently bounces — check it before changing Email Routing.

**Retention the notice promises** (each enforced in code; keep them in step):

| Data                  | Promise                     | Enforced by                                                                        |
| --------------------- | --------------------------- | ---------------------------------------------------------------------------------- |
| Uploaded source photo | within 24 h                 | inline delete on every terminal state + reaper pass 2 (`source.*` older than 23 h) |
| Result image          | within 7 days               | reaper pass 3 (`result.*` older than 167 h, RPC `stale_result_object_paths`)       |
| Account, `jobs` rows  | until deletion is requested | this procedure                                                                     |

**Rollout (2026-12-06):** migration `20261206120000_reaper_stale_result_paths` applied to prod at 15:23 UTC (dry run first); PR #397 merged as `9500002` and deployed (run 47667254641). Before the first tick: 32 result objects, 22 older than 7 days (oldest 2026-06-08). After the 16:00 UTC tick: 10 result objects, **0 older than 7 days**. `/privacy` returns 200 on luminacleanai.com with the footer link. `bread` set `enabled = false` by the owner in `/admin/cloud` (checked in `cloud_paths`), so the notice's "Bread is switched off" holds.

**Deleting an account on request** (only from the account's own e-mail address):

1. In the Supabase dashboard (project `luminaclean-prod`) → Authentication → Users, find the user by e-mail and copy their UUID.
2. Storage → `photos` bucket: delete the folder named with that UUID (every `source.*` and `result.*` under it). Do this **first**: deleting the auth user does not delete Storage objects.
3. Authentication → Users: delete the user. The `jobs` rows go with it (`on delete cascade`).
4. Check: `select count(*) from public.jobs where user_id = '<uuid>';` returns 0, and the bucket has no `<uuid>/` folder.
5. Reply to the requester that the account is deleted, and record only the date and "account deleted" in your own notes (no e-mail address here: this repository is public).

**What the notice claims about transfers, and what keeps it true:**

- OpenAI: "standard contractual clauses in our data processing agreement with OpenAI". OpenAI's DPA "supplements, and is incorporated into, the OpenAI Services Agreement" and is accepted by using the services, so it already covers this account. Signing it through the "Execute Data Processing Agreement" form (https://openai.com/policies/data-processing-addendum/) is **recommended, not required** (owner decision 2026-12-06): it gives a signed copy to send when a user asks for the safeguards.
- Replicate: **Bread stays off.** There is no data processing agreement or transfer mechanism with Replicate (its published terms show none), so the notice says Bread is switched off and receives no photos, and promises it will not be switched on before the notice covers it. The owner unticks `enabled` for `bread` in `/admin/cloud`. Re-enabling needs, in order: a signed Replicate DPA with a transfer mechanism, EXIF stripping on the Bread upload path, a statement on whether Replicate trains on inputs, and an updated `/privacy`.
- Cloudflare: "covered by the EU–US Data Privacy Framework and standard contractual clauses in our agreement with Cloudflare". Cloudflare's customer DPA is "incorporated by reference into our Self-Serve Subscription Agreement" with "no action required" (https://www.cloudflare.com/trust-hub/gdpr/), so it already applies.
- Sentry: "error reports for 30 days" holds on the free Developer plan. Changing the Sentry plan changes the period: update `/privacy`.

A copy-of-data request is answered from the same tables: the user's `auth.users` e-mail and creation date, and their `jobs` rows.

## Credential inventory (names + location, NEVER values)

| Credential                                           | Where it lives                                                          | Notes                                                  |
| ---------------------------------------------------- | ----------------------------------------------------------------------- | ------------------------------------------------------ |
| Cloudflare API token (CI)                            | GitHub secret `CLOUDFLARE_API_TOKEN`                                    | scoped for Workers deploy                              |
| Supabase PAT                                         | GitHub secret `SUPABASE_ACCESS_TOKEN`                                   | name `luminaclean-prod`, expires 2026-07-05            |
| Supabase service-role key (prod)                     | Worker secret `SUPABASE_SERVICE_ROLE_KEY` + Edge Function auto-inject   | RLS bypass — high privilege                            |
| Supabase publishable key (prod)                      | Worker secret `SUPABASE_KEY` + GitHub secret                            | `sb_publishable_…`, safe to expose                     |
| Resend API key                                       | Supabase prod SMTP password; Resend dashboard                           | name `supabase-smtp`                                   |
| Replicate token + webhook secret + DB webhook secret | **set 2026-06-08** — Edge Function secrets + Vault (flip-ON / D.1)      | webhook secret = Replicate's real account default (F1) |
| OpenAI API key (Sunburst)                            | Edge Function secret `OPENAI_API_KEY` — **set 2026-12-05** (§7 rollout) | Restricted, project `lumina-prod-sunburst` (§8)        |

## Pending / follow-ups

- **Admin test path (`cloud-admin-test-path`)** — migration `20261223120000_admin_test_path.sql` **not applied yet**; the owner-approved steps are in §7 "Admin test path — rollout".

- ~~**Sunburst path and maintainer bypass (`gpt-image-26-sunburst-delivery`)**~~ — **DONE 2026-12-05**: migration `20261205120000_sunburst_path_and_pilot_bypass.sql` applied before the merge, `OPENAI_API_KEY` set, #391 deployed, `sunburst` activated and piloted (10 of 10 delivered, verdict "continue"). **`sunburst` is now the active path, so lifting the pauses opens Cloud AI on OpenAI** — see the warning in §7 "Sunburst path and maintainer bypass — rollout". Record: that change's `evaluations/pilot.md`.

- **Provider seam marker (`cloud-ai-provider-seam`)** — migration **applied 2026-12-04** with `CLOUD_DAILY_CAP=0` kept; PR #387 merged and deployed the same day (CI run 47404058667, `deploy` succeeded). Record and read-back: §7 "Provider seam marker — rollout". Do not run its `db push` again.

- ~~**Cloud AI caps in the database + admin panel (`cloud-ai-paths-admin`)**~~ — **DONE 2026-12-03**: both migrations applied to `luminaclean-prod` before the merge, with `CLOUD_DAILY_CAP=0` kept; the full rollout, `ADMIN_USER_IDS` and the live panel included, was accepted in that change's Phase 5 (`context/archive/2026-11-26-cloud-ai-paths-admin/plan.md`, 5.4). Record and rollback: §7 "Cloud AI caps in the database + owner admin panel — rollout". Do not run its `db push` again.

- ~~**Replicate billing alert (the S-05 backstop)**~~ — **CLOSED 2026-08-26 as NOT AVAILABLE:** the self-service monthly spend limit was deprecated 2025-07-01, so the backstop S-05 promised never existed. Effective replacement already in place: prepaid credit **$19.77** with **auto-reload disabled** = hard ceiling. Full record + its four limits in §7. Optional, not taken: request a spend limit from Replicate support.

- ~~**Safe Browsing review**~~ — **RESOLVED 2026-06-07**: Google review passed, "Deceptive pages" false positive cleared, warnings being removed.
- ~~**#14** — disable workers.dev once branded domain is established~~ — **DONE 2026-08-07** (PR #113): `workers_dev:false` + `preview_urls:false` in `wrangler.jsonc`, plus http→https 301 in middleware. Archived → `context/archive/2026-06-06-disable-workers-dev-subdomain/`.
- **DMARC** — optional TXT for deliverability.
- ~~**Flip-ON** (S-05+S-08+S-09)~~ — **DONE 2026-06-08 (D.1)**: cloud LIVE, `CLOUD_DAILY_CAP=3`; GUC→Vault migration; Edge/Worker secrets set. Kill-switch: `wrangler secret put CLOUD_DAILY_CAP` → `0`. See `context/archive/2026-06-07-cloud-flip-on-revalidation/results.md`.
- **`www`** subdomain — optionally attach + redirect to apex.
- ~~**Reaper pg_cron enablement (prod)**~~ — **RESOLVED 2026-06-15:** migrations applied to prod, `pg_cron` enabled, `reaper-hourly` scheduled + ticking (8+ hourly runs `succeeded`; `/reap` → `200 {"swept":0}`; 0 lingering sources). See §2 Prod.
