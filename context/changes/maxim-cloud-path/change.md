---
change_id: maxim-cloud-path
title: "MAXIM as the Replicate Cloud AI path in /admin/cloud, in place of Bread"
status: implementing
created: 2026-12-14
updated: 2026-12-23
archived_at: null
---

## Notes

Add MAXIM ("Image Denoising" on Replicate, google-research/maxim) as a Cloud AI path chosen in /admin/cloud, replacing Bread as the Replicate path and sitting next to GPT-Image-2.6 Sunburst, which stays. Owner decision 2026-12-14 after maxim-denoise-spike: blind gate 2 PASS against Bread (8/8 vs bread-auto and bread-fixed, no MAXIM fidelity loss, context/archive/2026-12-13-maxim-denoise-spike/evaluations/gate2.md); blind gate 1 FAIL against control-full stands (evaluations/gate.md). Owner: "remis to nie porazka, maxim ma zastapic Bread"; "gpt-2.6 nie usuwamy tylko bedziemy operowac w admin panelu jaki silnik jest na stronie". Open points for planning: tiling orchestration in the Edge Function (one T4 call cannot hold a 9.8 MP frame; 1024 tiles, about $0.07–0.19 a photo), output size (Bread's 1536 cap vs full frame, tied to the unresolved full-size S17-05 sky loss), Local gamma LUT applied after MAXIM (gate 2 does not isolate the denoise from the gamma), a providers.ts registry entry, a cloud_paths provider/path migration, cost caps and USD estimate, and the MAXIM weights licence.

2026-12-22: owner decision — Phase 1 took the stop branch, and the owner chose a deterministic pipeline. The upload and MAXIM's Auto sampler both use a Pillow-exact Lanczos on a full-size decode read 1:1 in strips. The revised gamma rule for the re-measure is ΔLUT ≤ 2, with the highlight-guard decision unchanged. plan.md: Definitions, Critical Implementation Details, Phase 1 Overview, What We're NOT Doing, Phase 4 (new row 4.7), Performance Considerations.

2026-12-22: owner confirmed 1.3 (`evaluations/parity.md`, branch stop) at 23480b6. Not recorded: the preflight returned "plan.md absent at HEAD" because plan.md stays in the carry.

2026-12-22: owner re-confirmed 1.3 at a1bb8f6 after the planning artifacts were committed; recorded as accepted at a1bb8f6ea8d4453bde79bd59fc427630403dfcda.

2026-12-22: owner decision — review F1 (`reviews/impl-review-phase-2-3723c8a.md`): Phase 2's formatting gate is scoped to `tests/jobs.rls.test.ts`, because Prettier cannot parse SQL; plan.md Phase 2 Success Criteria.

2026-12-22: owner confirmed 4.5 and 4.6 at 419d400; recorded as accepted at 419d400face26efcaa979b9fedc6549a79c5aa9d.

2026-12-22: owner decision — review F1 and F2 (`reviews/impl-review-phase-4-419d400.md`): MAXIM's exact Auto sample runs only with the Cloud engine selected on the MAXIM path, once per photo; until then, and when it fails (with a Sentry warning), MAXIM's Auto uses the canvas sample. Fixed in the Phase 4 review-fix commit.

2026-12-22: reopened 4.5 — was accepted at 419d400face26efcaa979b9fedc6549a79c5aa9d; changed: src/components/enhance/EnhanceWorkspace.tsx

2026-12-22: owner re-confirmed 4.5 at 7dd5a6f after the review fixes (new screenshot); recorded as accepted at 7dd5a6f35d9c57d90976de874929ada61afb521f.

2026-12-22: reopened 4.5 — was accepted at 7dd5a6f35d9c57d90976de874929ada61afb521f; changed: src/components/enhance/EnhanceWorkspace.tsx (Phase 5 wires the gamma result; the panel code is unchanged)

2026-12-22: send intent send:review resolved delivered by the owner

2026-12-22: owner decision on the Phase 5 review (reviews/impl-review-phase-5-fc0a8b2.md): fix all four findings. F1: the first render of each MAXIM result uses the live gamma at once, later moves keep the 350 ms debounce, so `useCloudGamma` takes the live gamma and `debounceMs`. F2: the fallback shows the cached raw PNG through its own object URL. F3: Start over drops the published payload; the warning dedup is keyed weakly. F4: a two-token cancel test. plan.md Phase 5 §3 and §4 edited (owner decision 2026-12-22).

2026-12-22: owner decision on the Phase 5 re-review (round 2, F5): fix it — a new slider request invalidates the render in flight at once; the shown image stays until the newest render lands.

2026-12-22: owner decision — the parameter sliders had no accessible name (Radix left `aria-label` on the root span, not the role=slider thumb); Phase 6 fixes it in `src/components/ui/slider.tsx` so the spec locates the brightness slider by role; plan.md Phase 6 Changes Required.

2026-12-23: the owner accepted 4.5, 5.5, 5.6 and 6.3 at f3eefba. 4.5–5.6 rest on a Lead run of the Phase 6 stub flow on the local stack (panel screenshots, luma per slider step, 0 http(s) requests during the re-tune, the downloaded .jpg byte-identical to the shown image; evidence kept in the gitignored test-photos/private/maxim-cloud-path/acceptance-p5-20261223-1807/); 6.3 on the Phase 6 deliberate breaks.

2026-12-23: owner decision on the Phase 6 review (reviews/impl-review-phase-6-f3eefba.md): F1, F2 and F3 accepted and queued in follow-ups/review-fixes.md. F1 and F2 are a pattern every cloud spec shares (taken from the Sunburst spec, as the plan asked), so they are fixed once across all four; F3 affects no current caller.

2026-12-23: owner decision — after PR #416 rebase-merged, every Progress commit suffix, the nine `accepted at` revisions (1.3, 2.4, 3.5, 4.5, 4.6, 5.5, 5.6, 6.3, 7.4) and the Phase 1 commit pointer in Critical Implementation Details were repointed from branch SHAs to their tree-identical master SHAs. plan.md: Progress and Critical Implementation Details.

2026-12-23: owner confirmed 8.3–8.6 in substance (`evaluations/rollout.md`). They are to be recorded at a master SHA after the rollout PR merges, not at a branch commit.

2026-12-23: after PR #417 rebase-merged, 8.1 and 8.2 were repointed from 129ce3c to 5194bb7 (identical tree). The owner's confirmation of 8.3–8.6 is recorded at 64ce425f67c94cfc2baa2fd0ccdcf0b155865ea8, #417's tip on master.
