---
change_id: local-auto-deterministic-sample
title: "Give the Local engine's Auto one deterministic sample, computed in a worker"
status: archived
outcome: completed
created: 2026-12-25
updated: 2026-12-27
archived_at: 2026-12-27T21:51:42Z
archive_commit: b96f6b5
sync: none
---

## Notes

Make the Local engine's Auto deterministic across browsers: today Local samples luma through a canvas drawImage downscale whose result depends on the browser and GPU, so on knife-edge photos such as S17-04 Local's Auto gamma lands on different sides of the highlight guard (maxim-cloud-path frame.md § Browser parity). The deterministic sampler already exists for MAXIM (sampleMaximLuma, Pillow-exact Lanczos). This change was split out of maxim-cloud-path by owner decision 2026-12-22 because it changes Local in production. Predecessor: maxim-cloud-path. Owner asked the Lead on 2026-12-25 to run it autonomously ("rob automatycznie"); push, merge and spend still need the owner.

2026-12-26: owner decision — review impl-review-90e36d7: F2 keep a slider moved during the analysis (recorded as a rule), fix F3 and F4; plan.md Definitions ("Enhance waits for Auto", "Fallback", "Slider moved during the analysis") and Desired End State.

2026-12-26: owner decision — ai-review P2 on #427: the Phase 2 report contract now matches the code, report(reason, error, outcome) with the size from the caller; plan.md Phase 2, Changes Required §2 Contract.

2026-12-27: manual acceptance — owner confirmed 3.8 and 3.9 at 8917aeb4cc8a68bd574f3acf7c98ab1ead03e7ff. On the owner's request the Lead ran both checks on 2026-12-27 and the owner confirmed from its measurements. 3.8: desktop Chromium against `npm run build && npx wrangler dev`; Auto came from the worker, with Enhance available after 1.7 s (licensed 21, 6016×4000), 1.8 s (licensed 06, 5712×4284) and 2.0 s (a local 7992×5328 upscale of 21), and Enhance produced a result each time. One 0.2–0.4 s long task right after selecting 06 and the upscale is not attributed. An 8496×5664 upscale got Auto in 2.1 s and was refused by the existing 8000 px limit (`MAX_IMAGE_DIMENSION`). 3.9: luminacleanai.com in Playwright's Pixel 7 emulation with 4× CPU throttling, not a physical phone (owner accepted the emulation); Enhance was available after 0.7 s (licensed 05, 12.5 MP) and 1.7 s (licensed 06, 24 MP), and no request after selection carried the photo. Screenshots: `test-photos/private/accept-3.8-*.png`, `accept-3.9-*.png` (gitignored).
