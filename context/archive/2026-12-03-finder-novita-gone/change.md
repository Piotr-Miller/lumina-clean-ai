---
change_id: finder-novita-gone
title: "Route the AI review finder off Novita, which no longer serves z-ai/glm-4.6"
status: archived
outcome: completed
outcome_note: "Fix merged in PR #385 (6e8d531); live ai-review run 47201095048 passed on Venice. No plan.md or implementation review: a one-constant fix done directly on the owner's request."
created: 2026-12-03
updated: 2026-12-03
archived_at: 2026-12-03T21:03:10Z
archive_commit: 47e997d
sync: none
---

## Notes

- **Symptom:** the `ai-review` job exits 1 with `No allowed providers are available for the selected model. Providers serving z-ai/glm-4.6: venice, deepinfra, z-ai, but your request's provider.only preference permits only: novita.` Seen in runs 45897604262 and 45898067304 (2026-11-26) and 47176588994 and 47179481970 (2026-12-03). The last full green run was 45709481738 on 2026-11-25 at 22:00 UTC.
- **Cause:** `DEFAULT_FINDER_PROVIDERS = ["novita"]` in `packages/code-reviewer/src/config.ts`, and OpenRouter dropped Novita for `z-ai/glm-4.6`.
- **Owner decisions, 2026-12-03:**
  - First: park the fix and move to GLM 5 later. Superseded the same evening.
  - Then: do not move to GLM 5; fix the current setup now. The model stays `z-ai/glm-4.6`, and only the finder's provider list changes.
- **Fix:** `DEFAULT_FINDER_PROVIDERS = ["venice", "deepinfra", "z-ai"]`, with fallback within that list (routing shape unchanged). The order follows G1 reliability in the 2026-10 gate (`context/archive/2026-09-24-finder-serialization-outage/gate.md:126-131`): Venice 10/10, DeepInfra 5/10, Z.AI with 429s on G2. All three advertise `tools` and `reasoning` on 2026-12-03, so `require_parameters` admits them.
- **Known limits, accepted as "fix what is there":**
  - None of these endpoints passed the full 2026-10 gate. Venice missed the stale closure once in G3 and flagged findings on the clean diff in G2.
  - Novita never passed it either: it was a provisional probe result that failed the hand-read.
- **Not done:** no paid gate measurement. Verification is the live `ai-review` run on this change's PR. For context, GLM 5.3 was measured in 2026-10 on the unmerged branches `feat/finder-glm-5-3` and `feat/finder-glm-5-3-high`: not admitted at effort low (hand-read), and screening stopped on cost at effort high.
