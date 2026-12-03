---
change_id: finder-glm-5
title: "Move the AI review finder off z-ai/glm-4.6 to GLM 5"
status: new
created: 2026-12-03
updated: 2026-12-03
archived_at: null
---

## Notes

finder-glm-5 — AI review finder fails since 2026-11-26: OpenRouter no longer serves z-ai/glm-4.6 via novita (provider.only=["novita"]). Owner decision 2026-12-03: park; future fix = move the finder to GLM 5 (z-ai/glm-5). Status: parked.

- **Parked by the owner on 2026-12-03.** Until it is picked up, `ai-review` stays red on every PR that reaches the model. It is advisory, so it blocks nothing.
- **Symptom:** the `ai-review` job exits 1 with `No allowed providers are available for the selected model. Providers serving z-ai/glm-4.6: venice, deepinfra, z-ai, but your request's provider.only preference permits only: novita.` Seen in runs 45897604262 and 45898067304 (2026-11-26) and 47176588994 and 47179481970 (2026-12-03). The last full green run was 45709481738 on 2026-11-25 at 22:00 UTC.
- **Cause:** the finder pins `DEFAULT_FINDER_PROVIDERS = ["novita"]` in `packages/code-reviewer/src/config.ts:130` (pinned in `config.test.ts:159`), and Novita dropped `z-ai/glm-4.6`. Repo variable `OPENROUTER_REVIEW_MODEL` is `z-ai/glm-4.6`, and `DEFAULT_MODEL` in `config.ts:14` is the same.
- **OpenRouter endpoints on 2026-12-03:** glm-4.6 is on `deepinfra/fp4`, `deepinfra/fp4/flex`, `venice/fp4` and `z-ai/fp4`. glm-5 is on `streamlake/fp8`, `baidu/fp8`, `siliconflow/fp8`, `amazon-bedrock` and `z-ai/fp8`, and all of them advertise `tools`. Re-read the list before planning, because it changes.
- **Rejected for now:** keeping glm-4.6 on `deepinfra`. In the 2026-10 gate, DeepInfra failed G1 (5/10, five HTTP 429s) and G2 (4/5): `context/archive/2026-09-24-finder-serialization-outage/gate.md:130`.
- **Measurement precedent:** gates G1–G4 and their budget rules are in the same `gate.md`. Novita itself was a provisional Phase 0 probe result and never passed the gate (`config.ts:122`). The swap needs a measurement for the model and each endpoint, plus updates to `DEFAULT_MODEL`, `DEFAULT_FINDER_PROVIDERS`, their tests, the `OPENROUTER_REVIEW_MODEL` variable and `context/foundation/ai-review-pipeline.md`.
