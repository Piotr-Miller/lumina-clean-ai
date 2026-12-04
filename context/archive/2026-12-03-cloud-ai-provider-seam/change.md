---
change_id: cloud-ai-provider-seam
title: "Add a Cloud AI provider seam so a non-Replicate path can run behind /start"
status: archived
outcome: completed
created: 2026-12-03
updated: 2026-12-04
archived_at: 2026-12-04T19:18:17Z
archive_commit: 5d7d211
sync: none
---

## Notes

Predecessor: cloud-ai-paths-admin

- **Why now:** this is the first of two steps toward the owner's 2026-11-25 decision to take GPT-Image-2.6 Sunburst to production (`context/archive/2026-11-21-gpt-image-26-wider/change.md` § Outcome). Sunburst runs on the OpenAI API (`v1/images/edits`), not on Replicate. The roadmap's parked items say the delivery needs this seam first (`context/foundation/roadmap.md`, "Cloud AI provider seam" and "GPT-Image-2.6 Sunburst delivery").
- **Owner decision, 2026-12-03:** the seam ships first as its own change. Sunburst delivery is a separate change opened after this one.
- **Scope from the roadmap item:**
  - a provider interface behind `/start`;
  - a provider-neutral "reached the provider" marker for the counted-job predicate in `public.admit_cloud_job` (today `replicate_prediction_id`, which a GPT call never sets);
  - a synchronous completion path that fits the 2 s pg_net trigger window (`context/archive/2026-11-26-cloud-ai-paths-admin/frame.md` § Verification).
- **Not in scope:** the Sunburst path itself, its production parameters, cost estimate and altered-content risk. Those belong to the delivery change. Cloud stays paused.
- 2026-12-04: reopened 1.4 — was accepted at de255ec51261015d8178006aefebef9889035e2a; changed: context/changes/cloud-ai-provider-seam/evaluations/waituntil-probe.md (impl review phase 1, F3: type-check record added)
- 2026-12-04: re-confirmed 1.4 — was accepted at de255ec51261015d8178006aefebef9889035e2a; accepted at 7219a37f6b72f77d89b4b0b2bc6bddee23928aa7
- 2026-12-04: owner decision — Phase 4 sweep widened to code and the old counted-job wording (impl review phase 2 F1); plan.md Phase 4 Contract
- 2026-12-04: reopened 2.6 — was accepted at 5a70052b33ade7045b26229c2b893bfe3ac5f51b; changed: src/lib/services/photo-job.service.ts (impl review phase 2 F1: sweep doc comment reworded)
- 2026-12-04: re-confirmed 2.6 — was accepted at 5a70052b33ade7045b26229c2b893bfe3ac5f51b; accepted at 927b48611129c2998a4e69405fc2a8a5613e5671
- 2026-12-04: owner decision — CloudProvider gains an optional pre-claim `prepare()` hook whose result `start()` receives; plan.md Phase 3 §1 Contract
- 2026-12-04: reopened 2.6 — was accepted at 927b48611129c2998a4e69405fc2a8a5613e5671; changed: src/lib/services/photo-job.service.ts (phase 3: markJobFailed gains the state-specific `fromStatus` guard, review F12)
- 2026-12-04: owner decision — fix impl review phase 3 F1, F2, F3 (flush after the failure write; early-failure writes in waitUntil; own-key provider lookup); reviews/impl-review-phase-3-aebb42d.md
- 2026-12-04: re-confirmed 2.6 — was accepted at 927b48611129c2998a4e69405fc2a8a5613e5671; accepted at 475515a2e9f59a03ad19e51926ce20c5acd017ce
- The local Supabase check ran the Bread start core with three stubbed Replicate 429 responses. The job finished `failed` with `provider_rate_limited`, retained `provider_called_at`, and had no prediction ID. Global and Bread daily usage both rose from 0 to 1, and admission at a cap of 1 returned `daily_cap`.
- 2026-12-04: confirmed 3.6 — accepted at 76749b97a7d6167d1d0136ba2f0d0dec40695aa8. The local DB trigger (vault secrets set for the check, removed after) fired `/start` for job 057b9d6c-3e46-4b8b-9a1e-2ab21b5c6285; the claim set `provider_called_at`, a real Replicate create (no webhook, local opt-in) returned prediction nb7zx09rdsrga0d288krjp7bm0, and `/start` answered 200. The E2E stub's signed `/callback` completed it: `succeeded`, `result_path` `{user}/{job}/result.391becaa-….jpg` (bucket-relative, per attempt). The owner read it through a signed URL with their own session (200 `image/jpeg`) and opened it in the browser. An earlier run without a token failed pre-claim as `start_failed` with no marker.
- 2026-12-04: owner decision — fix impl review phase 4 F1, F2, F3 (historical note in mvp-check-report EN+PL; predecessor Pending entry marked done; created_at windows in the rollout runbook and roadmap); reviews/impl-review-phase-4-ad5fab3.md
- 2026-12-04: reopened 3.6 — was accepted at 76749b97a7d6167d1d0136ba2f0d0dec40695aa8; changed: supabase/functions/enhance/index.ts (full impl review F1: `/cancel` catches a failed job read — warn, Sentry, 200 `{canceled:false}`)
- 2026-12-04: confirmed 3.6 — accepted at f385c596c26efc35ac6adbdf37b578ab28536f2c (reopened from 76749b97a7d6167d1d0136ba2f0d0dec40695aa8 by the full-review F1 fix). The owner confirmed on the evidence that the only change in its surface since 76749b9 is the `/cancel` try/catch in `supabase/functions/enhance/index.ts` (+19/−1); the Bread path it checks is unchanged.
- 2026-12-04: re-confirmed 1.4 — was accepted at 7219a37f6b72f77d89b4b0b2bc6bddee23928aa7; accepted at b312442e9cad1b19f4b087463ebcd250a03a583b
- 2026-12-04: re-confirmed 2.6 — was accepted at 475515a2e9f59a03ad19e51926ce20c5acd017ce; accepted at b312442e9cad1b19f4b087463ebcd250a03a583b
- 2026-12-04: re-confirmed 3.6 — was accepted at f385c596c26efc35ac6adbdf37b578ab28536f2c; accepted at b312442e9cad1b19f4b087463ebcd250a03a583b
- 2026-12-04: re-confirmed 4.3 — was accepted at ad5fab3819c6dc80d361067c3d955f33b4c998b0; accepted at b312442e9cad1b19f4b087463ebcd250a03a583b
- 2026-12-04: re-confirmed 5.2 — was accepted at bed3d56bbbfdbdaa280da6f02f54bd9fd5f99c29; accepted at b312442e9cad1b19f4b087463ebcd250a03a583b
- 2026-12-04: confirmed 5.3 — accepted at b312442e9cad1b19f4b087463ebcd250a03a583b. PR #387 merged at 19:02 UTC (master edfbfa9); CI run 47404058667 passed and its deploy job 145293577584 succeeded; production-config.md §7 names the run (PR #388). The earlier rows were re-confirmed at the same master commit because the #387 rebase-merge rewrote their branch revisions; their surfaces were byte-identical, apart from #388's run-naming edit on 5.2's surface.
