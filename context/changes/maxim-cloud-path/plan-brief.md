# MAXIM as the Replicate Cloud AI path — Plan Brief

> Full plan: `context/changes/maxim-cloud-path/plan.md`
> Frame brief: `context/changes/maxim-cloud-path/frame.md`
> Research: `context/changes/maxim-cloud-path/research.md`

## What & Why

The goal is to add MAXIM ("Image Denoising" on Replicate) as a Cloud AI path, `maxim`, which the owner can choose in `/admin/cloud`. It replaces Bread as the Replicate path; GPT-Image-2.6 Sunburst stays.

The frame's reframed problem, after the 2026-12-22 verification:

> The path must deliver Local Auto's exposure faithfully, because that is what carried the win over Bread, together with a MAXIM denoise. The only form that fits the existing seam is downscale first, then one call.

The owner chose to stay with MAXIM on 2026-12-22 ("zostaje przy maxim").

## Starting Point

- **Rated recipe.** The blind set `maxim-recipe-verify-1` rated the one-call recipe as good as the rated `maxim-gamma`, and the gamma alone beat Bread 8 of 8. At Bread's size, the denoise tied gamma alone on 7 of 8.
- **Provider seam.** It has two providers, and Bread's Replicate code is generic except for its version and input.
- **Client.** The client knows only two modes, "generative" or "Bread".
- **Privacy.** `/privacy` promises that Replicate stays off until the notice covers it, and no Replicate DPA exists.

## Desired End State

- `/admin/cloud` lists a `maxim` path, disabled, at $0.0200 a job and 3/day, 30/month.
- Once it is activated, the enhance page:
  - shows one brightness slider with Local's Auto;
  - uploads an EXIF-free PNG of at most 1536 px;
  - waits up to 10 minutes after idle;
  - shows MAXIM's result brightened in the browser, and re-brightens it live without a new job.
- Production carries the code dark, and a maintainer smoke has proven the hosted path.
- Users get it only after Replicate signs a DPA and `/privacy` names Replicate.

## Key Decisions Made

| Decision                   | Choice                                                                                                                                                                  | Why (1 sentence)                                                                                                                | Source                      |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- | --------------------------- |
| Recipe                     | Downscale to ≤ 1536 px → one MAXIM call → Local's gamma LUT in the browser                                                                                              | It was rated blind as holding, and it fits the seam with no tiling                                                              | Frame (verify-1)            |
| Gamma                      | Local Auto (1.0–1.8) as one slider, re-tunable live after the result                                                                                                    | The rated gamma was Local Auto's, and re-tuning costs no job                                                                    | Plan (owner)                |
| Activation                 | Build dark, activate only after a Replicate DPA with SCCs                                                                                                               | `/privacy` and the 2026-12-06 decision allow no transfer without one                                                            | Plan (owner)                |
| Bread                      | Dormant: disabled, code kept, chroma and Convert-to-RGB untouched                                                                                                       | Removal is a separate change, and the panel can still switch back                                                               | Plan (owner)                |
| Rollout                    | Maintainer smoke behind the DB pause, then back to Sunburst                                                                                                             | It proves the hosted path without any user photo reaching Replicate                                                             | Plan (owner)                |
| Provider id                | `replicate-maxim`, path `maxim`, a factory shared with Bread                                                                                                            | The CHECK, registry and client keyed on provider (rule F4) need a distinct id                                                   | Plan (assumption)           |
| Estimate and caps          | $0.0200, 3/day, 30/month                                                                                                                                                | The measured first-shape processing of 69–79 s × $0.000225/s, rounded up                                                        | Plan (assumption)           |
| Watchdog                   | 600 s for MAXIM only, with honest cold-start copy, no keep-warm                                                                                                         | A cold call took 460 s, and keeping it warm costs about $19 a day                                                               | Research (spike B) + Plan   |
| Upload                     | Always an EXIF-free PNG, long edge exactly 1536 when larger                                                                                                             | PNG is the rated input, and a fixed long edge keeps few compile shapes                                                          | Plan (assumption)           |
| Gamma failure              | Show and download the raw MAXIM result, with a note and a Sentry warning                                                                                                | No silent degradation (lessons)                                                                                                 | Plan (assumption)           |
| Resampler and Auto sampler | Pillow-exact Lanczos on a full-size decode read 1:1 in strips, for the upload and for MAXIM's 512 px Auto sample; gamma rule ΔLUT ≤ 2 with the guard decision unchanged | Phase 1: canvas scaling missed the rated inputs 8/8 and flipped S17-04's γ; Chromium's decode is bit-identical to the rated one | Plan (owner, after Phase 1) |

## Scope

**In scope:**

- the migration (CHECK and a disabled row);
- the Edge provider factory and the MAXIM entry;
- the client MAXIM mode (PNG upload, gamma panel, 600 s watchdog, copy);
- the client gamma result with live re-tune;
- one E2E spec;
- doc pointers;
- the dark rollout and maintainer smoke;
- the post-DPA privacy notice.

**Out of scope:**

- tiling and full-size output;
- removing Bread;
- a server-side pixel check;
- keep-warm;
- JPEG input to MAXIM;
- chroma on MAXIM;
- any Sunburst or admission change;
- rewording the sign-in prompt's "noticeably cleaner" claim (flagged for the owner).

## Architecture / Approach

```
browser: redraw → PNG ≤1536 ─PUT→ storage ─DB webhook→ Edge /start
  → replicate-maxim provider: POST /predictions {version 494ca4d5…, input {model, image}}
  → Replicate ─webhook→ /callback → stores result → Realtime
browser: decode once → LUT(γ) → JPEG q0.92 → slider + Download; γ change → re-apply (no request)
```

## Phases at a Glance

| Phase                   | What it delivers                                            | Key risk                                    |
| ----------------------- | ----------------------------------------------------------- | ------------------------------------------- |
| 1. Measure              | Browser downscale and Auto gamma vs the rated inputs (free) | Gamma differs → premise fails, stop         |
| 2. Database             | CHECK + disabled `maxim` row                                | Local `db reset` wipes the dev DB           |
| 3. Edge provider        | Factory, MAXIM entry, Deno tests                            | Changing Bread's body by accident           |
| 4. UI: mode and upload  | PNG ≤ 1536, gamma panel, 600 s watchdog, copy               | An unknown provider falling back to Bread   |
| 5. UI: gamma result     | Client LUT, live re-tune, Download parity                   | Object-URL leaks, stale renders             |
| 6. E2E                  | MAXIM path end to end in a browser                          | Stub drift from the real callback           |
| 7. Pointers             | AGENTS.md, idea-notes, foundation docs                      | A stale "two paths" claim                   |
| 8. Dark rollout         | `db push`, merge, maintainer smoke (paid, ≤ $0.10)          | Wrong signing secret or `EDGE_FUNCTION_URL` |
| 9. Privacy + activation | `/privacy` names Replicate; the owner activates             | **Blocked until a Replicate DPA**           |

**Prerequisites:**

- the local Supabase stack (podman notes in `run-local-stack`);
- `~/.deno/bin/deno`;
- licensed tuning photos in `test-photos/private/`;
- the owner for every production, paid and DPA step.

**Estimated effort:** about 5–7 sessions for Phases 1–8. Phase 9 waits on Replicate.

## Open Risks & Assumptions

- **DPA.** Replicate may never offer one to a self-serve account. Then `maxim` stays dark and Sunburst stays active.
- **Fidelity.** The rated recipe used Lanczos inputs. Canvas may differ, and Phase 1 decides.
- **Unrated parts.** One rater, Bread's size only, and real Local never rated. MAXIM's denoise tied gamma alone on 7 of 8.
- **Cost of a bypassing client.** It can send a larger image, at a few cents a job, bounded by the job caps.
- **Predictor image.** The 2022 Cog image was not compared byte for byte with GitHub main.

## Success Criteria (Summary)

- An owner-activated `maxim` path gives a brightened, denoised result that matches the rated recipe, re-tunable at no cost.
- A photo's location and camera data never leave the browser on this path.
- No user photo reaches Replicate before the DPA and the new `/privacy` text exist.
