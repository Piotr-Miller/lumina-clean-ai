---
change_id: gpt-image-26-sunburst-delivery
title: "Deliver GPT-Image-2.6 Sunburst as an opt-in Cloud AI beta path"
status: archived
outcome: completed
created: 2026-12-04
updated: 2026-12-06
archived_at: 2026-12-06T12:28:44Z
archive_commit: 5d02be7
sync: none
---

## Notes

Predecessor: cloud-ai-provider-seam (`context/archive/2026-12-03-cloud-ai-provider-seam/`).

- **Why:** the owner decided on 2026-11-25 to take GPT-Image-2.6 Sunburst to production even though `gpt-image-26-wider` ended in FAIL (`context/archive/2026-11-21-gpt-image-26-wider/change.md` § Outcome). The provider seam, the prerequisite for this change, was archived on 2026-12-04.
- **Owner decisions, 2026-12-04** (the four questions the roadmap left open):
  - **Who picks the path.** The admin selects Bread or Sunburst as the active path in `/admin/cloud`, through the existing single-active-path policy; ~~`p_path_id` stays `null`~~ (revised in the second round below: the client sends the path it showed). Local remains the default engine. When Sunburst is the active path, the app labels Cloud AI as "Cloud AI · Generative edit" before upload, and the user opts in for each photo.
  - **Production parameters.** The tested recipe: `gpt-image-2.6-sunburst` via `/v1/images/edits`, `complexity=low`, `quality=high`, `moderation=auto`, one PNG, with the study's prompt and input preparation. The aspect ratio is preserved without cropping, and output is capped at 3,686,400 px (`scripts/gpt26/configs/gpt26-wider.json` `size_rule`). One provider attempt per admitted job.
  - **Altered content.** ~~The app shows: "Cloud AI may redraw faces, change text, or remove faint details. Compare with your original before downloading."~~ (warning text and pause rule revised in the second round below.) The original stays available in the comparison, with an easy switch to Local. The first pilot outputs are reviewed at full size, especially faces, lettering and night skies. ~~Sunburst is paused if the pilot finds a material content change.~~
  - **Cost estimate.** Seed `cloud_paths.est_cost_usd` at `0.2100`. That is the highest per-attempt bound in the study; the bound formula at 3,686,400 px gives $0.202, which rounds up to $0.21. Known billing averaged about $0.08 per delivered image ($1.2831 over 16). Re-check the estimate against hosted usage at the largest allowed size before enabling access. Start at 3 jobs/day and 30/month, which is $0.63/day and $6.30/month estimated.
- **Owner decisions, 2026-12-04, second round** (approved after `research.md` Open Questions 1–8 and its follow-up check; the corrections from that check are included):
  - **What OpenAI receives.** On the Sunburst path the browser redraws **every** photo to an sRGB JPEG before upload, so no EXIF or GPS data leaves the browser. It uses its own quality constant of 0.95, not the shared `JPEG_QUALITY = 0.92`. The redraw downscales to a pixel bound of about 12 MP or less, so large photos do not fail on browsers that cap canvas size. This differs from the study, which sent full-resolution inputs; OpenAI billed only about 1,500 input image tokens even for 24 MP photos. Canvas cannot force 4:4:4 chroma. The Bread-only "Convert to RGB" re-submit cannot occur on this path. Bread also receives EXIF today; that is a separate change.
  - **Consent race.** The client sends the path it showed the user as `p_path_id`. A mismatch returns `no_path`, which the user sees as 503 `cloud_paused`. The admin still picks the active path.
  - **Chroma post-pass.** It is off for Sunburst: `chromaEnabled` is the flag and the active path being `bread`, computed server-side in `index.astro`, with the E2E override keeping its precedence.
  - **`moderation_blocked`.** It has an explicit mapping and copy, and Try again is shown: "The provider's safety filter blocked this result. It sometimes happens with ordinary photos. You can try again (it counts toward today's limit) or use the Local engine." No raw OpenAI error text reaches the user for any Sunburst failure.
  - **Timeout.** It is 120 s, with its own code `provider_timeout`, mapped explicitly to the existing "took too long" copy. The 150 s limit applies to the whole worker, so 120 s does not guarantee completion. The 300 s watchdog and `/reap` remain the backstop, and the job still counts. The hosted pilot watches for this.
  - **Spend ceiling.** Corrected the same day: OpenAI says a prepaid balance is not an instantaneous cutoff. Usage after $0 can show as a negative balance ("Do not rely on the prepaid balance as an instantaneous spending cutoff", help.openai.com article 8264644, read 2026-12-04). The ceiling is therefore the **project hard limit**. The owner set it up on 2026-12-04, as shown in the dashboard:
    - project `lumina-prod-sunburst`;
    - **Project spend limit $10.00/month, "Limit enforced"**, with alerts at $5 (50%) and $10 (100%);
    - **Allowed models: only `gpt-image-2.6-sunburst`**;
    - a project-scoped **Restricted** key with only Model capabilities → **Images (`/v1/images`) = Request**; everything else None, Moderations included, because `moderation=auto` runs inside the images call.

    Prepaid credit is the backstop. The org-level auto-reload was ON ($5 → $10, no monthly limit) and the owner turned it **OFF** on 2026-12-04; the dashboard now reads "When your credit balance reaches $0, your API requests will stop working". Balance $6.53, about 80 calls at $0.08. Error mapping the plan must cover: once a limit is hit, OpenAI returns codes that are **not** rate limits. `credit_balance_exhausted` comes when the prepaid balance runs out. `api_key_spend_limit_exceeded` (HTTP 429) comes from a key-level limit; ~~the docs do not give the error code for the project hard limit~~ (corrected 2026-12-05, plan-review F3: 429 `project_spend_limit_exceeded`). These must not surface as `provider_rate_limited` ("Cloud AI is busy"). They map to a distinct code that alerts the owner.

  - **Output.** The output is delivered as is: about 3.6 MP, as an untagged PNG. The existing resolution note beside Download covers it, and it is neither upscaled nor colour-tagged.
  - **Copy.** On the Sunburst path, the in-app copy replaces the cold-boot hints, "night-photo model" and "GPU time". The "deleted within 24 h" claim is not shown until OpenAI's data retention is checked. The consent text says the photo goes to OpenAI. The landing page and guides are updated before the public beta.
  - **Warning text.** "Cloud AI may redraw faces, change or invent text, add or remove details, and shift colours. Compare with your original before downloading."
  - **Pause rule.** Sunburst is paused after one pilot output rated `significant` or `severe` on the study's scale, or after one change of a kind the warning does not cover. Changes rated `minor` that the warning covers do not pause it. No study output reached `significant` or `severe` (0 of 22). The wider study rated 10 of 16 `minor` and 6 `none`. Faces turned into different people were rated `minor`, so face risk rests on the warning, not on this rule.
  - **Pilot sample.** The first 10 outputs, from the owner's private photos and none from the S17 set. At least 2 must have faces, 2 signage and 2 night skies.
- **Rollout.** Public Cloud stays paused through a maintainer-only hosted pilot. Before the beta opens, verify on the hosted runtime that a real job completes after `/start` returns 202 (`waitUntil`), that the result opens in the app, and that a provider failure still counts against the cap. The seam left this hosted check to this change.
- **Checked against the study, 2026-12-04:** quality favoured GPT in 15 of 16 pairs; fidelity preferred Local in 9 of 16; per-call p95 was 36.7 s (`evaluations/verdict.md`, `run.md`). Differences from the study:
  - The study allowed one retry on `moderation_blocked`: 1 of 17 first attempts was blocked and recovered on retry. With one attempt per job, roughly 1 job in 17 would fail on moderation. It needs a dedicated error code and user-facing copy.
  - The study's 900 s per-call timeout exceeds the Edge Function's 150 s wall clock.
- **Carried from the seam's "What We're NOT Doing":** the OpenAI key as an Edge secret, an `sk-…` pattern in the Sentry scrub, `openai` added to the `cloud_paths.provider` CHECK, and verification of `waitUntil` on the hosted runtime. Also from the seam: a `modelVersion` for sync results (review F6), the sync `/cancel` copy (the Worker's "Replicate prediction was NOT stopped" text misleads), and an end-to-end proof of the sync path.

- **Plan review triage, 2026-12-05** (`reviews/plan-review.md`; the owner asked to apply every recommended fix, which settles the points below):
  - **Small photos (F2).** A photo of any size is accepted if its aspect is 3.0 or less. The study's size rule never refuses a small photo: it returns about 3.6 MP, generatively upscaled (320×240 → 2192×1648). The pilot sample adds one photo of 1 MP or less.
  - **Failure hold (F5).** The pilot keeps an attempt ledger of every admitted Sunburst job. Sunburst is held for review if 3 or more admitted jobs fail, with any code, before the 10th delivered output. Check (d)'s forced failure and jobs the owner cancels do not count.
  - **Plan decisions confirmed (F10).** Admins in `ADMIN_USER_IDS` pass the env `CLOUD_DAILY_CAP=0` kill-switch as well as the DB pause; every cap and budget still applies to them. Consent holds across Try again on the same photo and clears on a new photo or Start over.
  - **Spend-limit codes (F3).** OpenAI's spend-limits guide documents 429 `project_spend_limit_exceeded` and `organization_spend_limit_exceeded`, and its rate-limits guide treats `insufficient_quota` and `billing_hard_limit_reached` as permanent (read via Context7, 2026-12-04). All map to `provider_billing_limit`, which also sends a dedicated Sentry alert.
  - **Pilot cap plan (F8).** The pilot runs at the seeded 3 jobs/day. A temporary raise in `/admin/cloud`, if the owner makes one, is recorded in `evaluations/pilot.md` together with its restore.

- 2026-12-05: owner decision — Phase 2 threads the required `pathId` through `submitCloudJob` with a temporary `"bread"` constant in `useCloudSubmit` until Phase 4 wires the prop, so typecheck and Bread stay green between phases; plan.md Phase 2 § 2a.
- 2026-12-05: owner decision — the pilot sample categories may overlap (a photo counts toward every category it meets), and every Sunburst output delivered after activation counts toward the 10 in order, hosted-check outputs included; plan.md Phase 7 § Changes Required (pre-registration).
- 2026-12-05: owner decision — the pilot inputs are 10 freshly sourced CC/PD Wikimedia Commons photos (none from any earlier corpus) instead of the owner's private photos, recorded as amendment A1 in `evaluations/pilot.md` before any Sunburst job was admitted.
- 2026-12-05: re-confirmed 1.4 — was accepted at 9634dcb08c68b9e80b6f6a7329d06faf3e46ede4; accepted at ea9dee43eb7e58c6276f17709af48087bc90070e (the old revision was rewritten by the rebase-merge of #391; its master equivalent has an identical tree)
- 2026-12-05: re-confirmed 2.4 — was accepted at 9634dcb08c68b9e80b6f6a7329d06faf3e46ede4; accepted at ea9dee43eb7e58c6276f17709af48087bc90070e (the old revision was rewritten by the rebase-merge of #391; its master equivalent has an identical tree)
- 2026-12-05: re-confirmed 3.5 — was accepted at 9634dcb08c68b9e80b6f6a7329d06faf3e46ede4; accepted at ea9dee43eb7e58c6276f17709af48087bc90070e (the old revision was rewritten by the rebase-merge of #391; its master equivalent has an identical tree)
- 2026-12-05: re-confirmed 4.5 — was accepted at c07e7d287899f8f0a71296136c21cd09a69c5347; accepted at ea9dee43eb7e58c6276f17709af48087bc90070e (the old revision was rewritten by the rebase-merge of #391; its master equivalent has an identical tree)
- 2026-12-05: re-confirmed 4.6 — was accepted at c07e7d287899f8f0a71296136c21cd09a69c5347; accepted at ea9dee43eb7e58c6276f17709af48087bc90070e (the old revision was rewritten by the rebase-merge of #391; its master equivalent has an identical tree)
- 2026-12-05: re-confirmed 5.4 — was accepted at c07e7d287899f8f0a71296136c21cd09a69c5347; accepted at ea9dee43eb7e58c6276f17709af48087bc90070e (the old revision was rewritten by the rebase-merge of #391; its master equivalent has an identical tree)
- 2026-12-05: re-confirmed 6.3 — was accepted at 070bf006fdedb5a49a38dc7994dd102cf8dc52ba; accepted at ea9dee43eb7e58c6276f17709af48087bc90070e (the old revision was rewritten by the rebase-merge of #391; its master equivalent has an identical tree)
