# LuminaClean AI – MVP Ideas

### Main Problem

Night and low-light photos taken on mobile devices suffer from heavy digital noise and underexposure. Fixing them manually requires desktop software and expertise, discouraging casual photographers from salvaging otherwise memorable shots.

### Minimum Feature Set

- AI-powered image enhancement via a cloud model (Bread on Replicate) — single upload, automatic denoising + exposure correction. **✅ LIVE in prod since 2026-06-08** (luminacleanai.com; `CLOUD_PIPELINE_ENABLED=true`, `CLOUD_DAILY_CAP=3`, kill-switch `=0`). **Paused since 2026-10-28** (`CLOUD_DAILY_CAP=0`) until a Cloud result meets the quality bar: S-19 closed without choosing a model (2026-11-03) and S-20's classical denoise pipeline failed its step 1 (2026-11-15). **Owner decision 2026-11-25:** GPT-Image-2.6 Sunburst goes to production despite its FAIL in `gpt-image-26-wider` (`context/archive/2026-11-21-gpt-image-26-wider/change.md` § Outcome); change `gpt-image-26-sunburst-delivery` adds it as a second Cloud AI path (`sunburst`, provider `openai`) that the owner activates in `/admin/cloud`, labelled "Generative edit" with per-photo consent, an EXIF-free redraw and an altered-content warning. It ships behind both pauses: only a maintainer in `ADMIN_USER_IDS` can submit, for a 10-output hosted pilot, and Cloud stays paused for users until the owner opens a beta after that pilot. Augmented with an adaptive **YCbCr chroma-denoise post-pass** that reduces colored shadow noise — flag enabled 2026-06-27 (change `bread-chroma-postpass`, S-11).
- Instant client-side processing as a free fallback (Canvas API: gamma correction + Gaussian blur)
- Dedicated toggle to switch between Cloud AI and Local engine (Strategy Pattern)
- Simple user account system for storing jobs and gating cloud usage (Supabase Auth + RLS)
- Before / After comparison slider for the processed result
- Async cloud pipeline: signed upload → Database Webhook → Edge Function → Replicate prediction with webhook callback → Supabase Realtime push to frontend
- Basic cost protection: RLS-gated cloud access + caps on Cloud AI ops. Originally one global daily cap (50 ops / day across all users, resetting at 00:00 UTC, configurable via `CLOUD_DAILY_CAP`), made atomic by S-16 (`atomic-cloud-daily-cap`, issue #191). **Since 2026-12 (change `cloud-ai-paths-admin`) the policy lives in the database**: global and per-path caps per UTC day and month, in job counts and in estimated USD, all enforced by one guarded database write — `public.admit_cloud_job`, a `SECURITY INVOKER` function that holds a transaction-scoped advisory lock across the counts and the insert, so simultaneous submissions at the boundary cannot all pass. `CLOUD_DAILY_CAP` remains an emergency override: `0` = kill-switch, a positive value caps the global daily count, unset leaves the database caps in charge. **Production is paused (`CLOUD_DAILY_CAP=0`, DB `paused`).**

**Added after MVP launch (post-MVP, already shipped):**

- **Adaptive parameters (Auto + manual sliders)** — after selecting a photo, a right-side panel (moved below the image on narrow screens) lets the user adjust Local `gamma` + blur intensity or Bread `gamma` + `strength`, starting from Auto-recommended values with the ability to override any slider manually (change `adaptive-enhancement-parameters`, S-12, PR #81).
- **Hard-cancel of an in-flight cloud job** — "Start over" during processing cancels the running Cloud AI job (flip `failed` / `error_code:"canceled"` + delete the orphaned source + best-effort Replicate `predictions.cancel` via a new Edge `/cancel` sub-path) (change `cloud-job-cancel`, PR #93).
- **Retention backstop (pg_cron)** — an hourly reaper deletes lingering `source.*` objects past the 24h window (change `retention-reaper`, S-10, PR #30). See also "What is NOT in MVP Scope".
- **Landing 2.0 + SEO** — below-the-fold growth: How-it-works / FAQ sections, three photography guides under `/guides/*`, sitemap (incl. guides), meta/OG/canonical, robots.txt, a 1200×630 OG card (change `landing-content`, PR #89).
- **Idle-session logout** — a signed-in user's session expires after 30 min of inactivity, enforced in middleware (change `session-idle-timeout`).
- **Custom production SMTP (Resend)** — transactional email (password reset, notifications) scaled past the built-in Supabase sender's cap; live in prod.
- **Owner admin panel for Cloud AI caps** — `/admin/cloud`, reachable only by the uuids in `ADMIN_USER_IDS` (404 for everyone else): today's and this month's counted jobs and estimated USD beside every global and per-path cap, budget and estimate, plus the DB pause and the active path (change `cloud-ai-paths-admin`). A role system stays out of scope.

### What is NOT in MVP Scope

- RAW format support (requires a dedicated server-side decoder and a RAW-domain model — separate Cog pipeline) — **now signalled as "coming soon"** (landing FAQ, 2026-07-07): still out of the current MVP for the reasons noted, but on the public post-MVP roadmap rather than a hard non-goal.
- Advanced local engine (OpenCV.js / WASM / Web Worker / CLAHE / NLM denoising)
- WebGPU shader-based processing
- Magic bytes file validation in Edge Functions
- Cloudflare Turnstile / WAF bot protection
- ~~Automatic raw-uploads retention cleanup (pg_cron)~~ — **now implemented** (change `retention-reaper`, Risk #5): an hourly pg_cron sweep deletes lingering `source.*` objects past the 24h-retention NFR window, backstopping the inline on-failure deletion. Reversed after a live prod breach (two source photos lingered ~7.7 days).
- Newer AI models (e.g. Retinexformer) requiring custom Cog deployment — still out of scope; considered as a parked Premium path (S-13). _(Note: the shipped chroma-denoise post-pass is a lightweight programmatic quality add-on to the Bread result, not a new model.)_
- Multi-format import (TIFF, etc.) — **except HEIC, now signalled as "coming soon"** (landing FAQ, 2026-07-07): HEIC is on the public post-MVP roadmap; TIFF and the rest stay out of scope.
- Social features (sharing galleries, public profiles)
- Mobile apps (web only at launch)

_Signalled as "coming soon" (outside the current MVP):_ UI localization to 7 languages (EN + DE, PL, FR, ES, UKR, ZH) — slice **S-15** is ready (UI copy already externalized) but **deliberately on hold** (user decision, 2026-07-10).

### Success Criteria

- ✅ End-to-end cloud flow works: upload JPG → Bread processes → result appears via Realtime push without page refresh
- ✅ Local engine produces a visible improvement (brighter, less noisy) on a sample night photo
- ⚠️ Toggle switches between engines seamlessly — ~~cloud result is noticeably better than local~~. **The toggle works; the quality claim is not yet demonstrated on representative night photos.** The 2026-08-31 trials showed poor Cloud results, but the three web test photos already contain a violet/magenta cast; for the byte-proven aurora input, 98.1% of magenta output pixels were magenta in the source. A Local-engine approximation shows a similar cast on all three. The earlier claim that Bread turns green into magenta is withdrawn. A direct Bread run at Auto's gamma `1.50` and strength `0.1216` did overexpose one licensed aurora photo (77.6% of pixels at V ≥ 0.90, versus 21.3% at `1.00` / `0.05`); both settings changed together, so gamma alone is not isolated. **S-17** (`cloud-quality-below-local`, [#203](https://github.com/Piotr-Miller/lumina-clean-ai/issues/203)) keeps Bread and targets Auto exposure calibration plus a representative Cloud/Local quality check. The model choice can be revisited if that check fails. Evidence and limits: `context/changes/cloud-quality-below-local/defaults-experiment.md`. **Still not demonstrated (2026-11-25):** S-17 closed without calibrating Bread, S-19 found no model that passed its core gate, and S-20 (`cloud-classical-denoise`, [#347](https://github.com/Piotr-Miller/lumina-clean-ai/issues/347)) failed its step 1 — two classical denoisers lost the blind gate against a no-denoise control, both losing faint stars on S17-03 (`context/archive/2026-11-03-cloud-classical-denoise/evaluations/step1b/gate.md`). A six-output screen of GPT-Image-2.6 Sunburst (`gpt-image-26-screen`, [#359](https://github.com/Piotr-Miller/lumina-clean-ai/issues/359)) passed its gate on 2026-11-21, 4 of 6 pairs at least a tie on fidelity against real Local (`context/archive/2026-11-05-gpt-image-26-screen/evaluations/verdict.md`). The wider blind comparison on all eight tuning photos (`gpt-image-26-wider`, 16 pairs, 2026-11-25) then came out **FAIL**: only 7 of 16 pairs at least a tie on fidelity (8 required), with real Local preferred as more faithful on the other 9; all 16 delivered, no GPT side rated significant or severe, $1.48 of the $3.50 cap (`context/archive/2026-11-21-gpt-image-26-wider/evaluations/verdict.md`). The owner nonetheless decided on 2026-11-25 to take GPT-Image-2.6 Sunburst to production in a separate change, a product call that does not demonstrate the quality claim. Cloud stays paused.
- ✅ Unauthenticated users can use the local engine; cloud requires login
- ✅ Rate limit correctly blocks the 51st cloud request within a UTC day (global cap, all users combined; prod threshold set conservatively to 3)
- ✅ Deployed and accessible on Cloudflare ~~Pages~~ **Workers** (SSR via `@astrojs/cloudflare`), on the branded domain **luminacleanai.com**
