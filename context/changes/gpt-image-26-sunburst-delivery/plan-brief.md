# GPT-Image-2.6 Sunburst Delivery — Plan Brief

> Full plan: `context/changes/gpt-image-26-sunburst-delivery/plan.md`
> Research: `context/changes/gpt-image-26-sunburst-delivery/research.md`

## What & Why

The owner decided on 2026-11-25 to take GPT-Image-2.6 Sunburst to production, although the wider study ended in FAIL on fidelity. This plan delivers Sunburst as an opt-in Cloud AI path. Users are told plainly that it is a generative edit, and they consent per photo. Public Cloud stays paused until a maintainer-only hosted pilot has been reviewed.

## Starting Point

The provider seam (archived 2026-12-04) already runs a synchronous provider inside `waitUntil` after a 202, and counts a job from the moment it is claimed. The admin panel handles any number of paths. What is missing:

- the OpenAI provider and its `sunburst` row;
- a way for the browser to know the active path;
- consent, warning and copy on the enhance page;
- a way for the maintainer to submit while production is paused.

## Desired End State

With `sunburst` active in `/admin/cloud`, a signed-in user sees "Cloud AI · Generative edit", the warning and an unticked consent that names OpenAI. After they consent, the browser uploads an EXIF-free sRGB JPEG of at most 12 MP. One OpenAI call runs, and the PNG lands in the before/after slider with the warning beside Download. Failures show their own messages and never OpenAI's text. With Bread active, nothing a user sees changes. The pilot record shows a working hosted sync path and the owner's review of 10 outputs.

## Key Decisions Made

| Decision               | Choice                                                                                                        | Why (1 sentence)                                                         | Source                           |
| ---------------------- | ------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ | -------------------------------- |
| Who picks the path     | Admin picks the active path. The client sends the path it showed as required `pathId`                         | A path switch can't spend one user's consent on another path             | Research + change.md round 2     |
| Input to OpenAI        | Browser redraw to sRGB JPEG q0.95, ≤ 12 MP, no EXIF                                                           | Keeps GPS on the device and stays closest to what the study sent         | change.md round 2                |
| Attempts and timeout   | One call, 120 s abort, `provider_timeout`                                                                     | Fits the 150 s per-worker wall clock; the slowest study call took 36.7 s | change.md round 2                |
| Moderation block       | Own code and copy; Try again shown                                                                            | The study's only block was a false positive and passed on retry          | change.md round 2                |
| Consent across a retry | Holds for that photo until a new photo or Start over                                                          | Per photo, not per click                                                 | Plan; owner confirmed 2026-12-05 |
| Raw provider text      | Never written to the job row; OpenAI's detail goes only to the Edge log                                       | OpenAI's moderation text names categories such as "sexual"               | Research follow-up               |
| Chroma post-pass       | Off unless Bread is active                                                                                    | It was never tested on GPT output and would turn the PNG into a JPEG     | change.md round 2                |
| Pilot while paused     | An admin in `ADMIN_USER_IDS` bypasses env `0` and the DB pause; caps still apply                              | A real hosted pilot without opening Cloud to the public                  | Plan; owner confirmed 2026-12-05 |
| E2E of the sync path   | Fixture-server stub via `E2E_OPENAI_BASE_URL`, honoured for loopback only; the spec stands in for the trigger | Exercises the real provider code without a key or spend                  | Plan                             |
| Spend ceiling          | OpenAI project `$10/month`, enforced; one model; Restricted key; auto-reload OFF                              | A prepaid balance alone is not a hard stop                               | change.md round 2                |
| Estimate and caps      | `est_cost_usd 0.2100`, 3/day, 30/month                                                                        | The highest per-attempt bound in the study                               | change.md round 1                |
| Pause rule             | One `significant`/`severe` output, or a change the warning does not cover                                     | The old wording would have fired on what the study already found         | change.md round 2                |

## Scope

**In scope:**

- A migration with the `openai` provider, the `sunburst` row and the admission bypass flag.
- `pathId` and the admin bypass in create-job.
- The Edge `openai` provider: size rule, multipart call, error codes, usage log, `sk-` scrub, sync `modelVersion`, and `/cancel` copy.
- The path-aware enhance page and FAQ, plus neutral guide wording.
- A Sunburst E2E spec.
- Documentation pointers.
- The hosted rollout and the 10-output pilot.

**Out of scope:**

- Opening the public beta.
- Stripping EXIF from Bread uploads.
- Retries.
- Stopping a billed call on cancel.
- Output upscaling or ICC tagging.
- Storing per-job actual cost in the DB.
- A "path changed" message.
- Beta marketing copy.

## Architecture / Approach

The browser reads the active path from a server-rendered prop. On Sunburst it redraws the photo, then calls create-job with `pathId`. `admit_cloud_job` (one guarded write) checks the path and, for an admin, skips only the pause. The trigger calls `/start`, which answers 202. Inside `waitUntil` it signs, claims (the job now counts), downloads the source, computes the size, calls `/v1/images/edits` once, validates the PNG and completes. The Realtime push renders the result. The OpenAI logic sits in a side-effect-free `openai-images.ts` so `deno test` covers every outcome.

## Phases at a Glance

| Phase                | What it delivers                                 | Key risk                                   |
| -------------------- | ------------------------------------------------ | ------------------------------------------ |
| 1. Database          | `openai` CHECK, `sunburst` row, `p_bypass_pause` | A stale 7-argument overload stays callable |
| 2. Admission API     | Required `pathId`, admin bypass                  | The bypass is reachable by a non-admin     |
| 3. Edge provider     | One OpenAI call, codes, scrub, `modelVersion`    | The size-rule port drifts from the study   |
| 4. Enhance UI        | Label, consent, redraw, warning, copy            | A Bread regression on the default path     |
| 5. E2E (`/rune-e2e`) | Consent → stubbed sync path → result             | The path switch overlaps other Cloud specs |
| 6. Pointers          | AGENTS, production-config, smoke, guides         | A stale "only replicate" claim             |
| 7. Rollout + pilot   | Hosted `waitUntil` proof, 10 reviewed outputs    | Material content change → pause            |

**Prerequisites:** the OpenAI project, limit and key, done 2026-12-04; the local Supabase stack for Phases 1 and 5; the owner for every Phase 7 step.

**Estimated effort:** about 4–5 sessions across 7 phases, plus one pilot session.

## Open Risks & Assumptions

- **Hosted `waitUntil`** has only been proven locally. Phase 7 check (a) is its first hosted run.
- **The wall clock is per worker**, so 120 s does not guarantee completion. The watchdog and `/reap` are the backstop, and the job counts.
- **Deploy order:** no window. The migration drops the 7-argument admission function, but the new argument defaults to `false`, so the old Worker's 7-key call still resolves, unbypassed, and a code revert needs no migration.
- **The Edge size refusal runs after the claim**, so it counts. It is reachable only by bypassing the browser's identical check.
- **Assumed without asking:** source via storage download; dimensions from the image header; `model_version = gpt-image-2.6-sunburst`; actual cost in an Edge log line.
- **Still open from research:** whether a moderation-blocked call is billed, OpenAI's data retention, and the hosted pg_net default. The FAQ omits the 24 h claim on Sunburst until retention is checked.

## Success Criteria (Summary)

- The maintainer's hosted Sunburst job completes after a 202, opens in the app, and a forced provider failure counts. A non-admin still gets 503.
- With Bread active, every existing test and the page behave as before. With Sunburst active, the consent gate, warning and EXIF-free upload are proven by the E2E spec.
- The pilot record holds the pre-registered review of 10 outputs and an attempt ledger checked against the failure hold, and a continue, hold or pause verdict.
