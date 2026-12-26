---
change_id: local-auto-deterministic-sample
title: "Give the Local engine's Auto one deterministic sample, computed in a worker"
status: impl_reviewed
created: 2026-12-25
updated: 2026-12-26
archived_at: null
---

## Notes

Make the Local engine's Auto deterministic across browsers: today Local samples luma through a canvas drawImage downscale whose result depends on the browser and GPU, so on knife-edge photos such as S17-04 Local's Auto gamma lands on different sides of the highlight guard (maxim-cloud-path frame.md § Browser parity). The deterministic sampler already exists for MAXIM (sampleMaximLuma, Pillow-exact Lanczos). This change was split out of maxim-cloud-path by owner decision 2026-12-22 because it changes Local in production. Predecessor: maxim-cloud-path. Owner asked the Lead on 2026-12-25 to run it autonomously ("rob automatycznie"); push, merge and spend still need the owner.

2026-12-26: owner decision — review impl-review-90e36d7: F2 keep a slider moved during the analysis (recorded as a rule), fix F3 and F4; plan.md Definitions ("Enhance waits for Auto", "Fallback", "Slider moved during the analysis") and Desired End State.

2026-12-26: owner decision — ai-review P2 on #427: the Phase 2 report contract now matches the code, report(reason, error, outcome) with the size from the caller; plan.md Phase 2, Changes Required §2 Contract.
