---
change_id: maxim-denoise-spike
title: "Spike: does MAXIM on Replicate denoise night photos without losing faint stars"
status: preparing
created: 2026-12-13
updated: 2026-12-13
archived_at: null
---

## Notes

Owner request 2026-12-13: "Zróbmy test MAXIM" — after a review of a Gemini answer that
recommended non-generative restoration models. S-19 (`context/archive/2026-09-28-cloud-model-comparison/`)
and S-20 (`context/archive/2026-11-03-cloud-classical-denoise/`) had already rejected NAFNet, SCI,
NLM and wavelet denoising; `google-research/maxim` on Replicate was the one untested candidate.

Spend: the owner accepted the proposed test (S17-03 and S17-04, about $0.06 a call, cap $0.50).
Only licensed tuning photos are sent; the s17-v2 holdout stays closed.

2026-12-13, after the crop spike: the owner asked for full frames ("zrob pelne kadry"). One call
cannot hold a whole frame (Replicate's T4 ran out of memory at 9.8 MP), so the frames go through
1024 tiles. The owner raised the spike's cap to $1.20 for all eight tuning photos.

2026-12-13, after the full-frame spike: the owner chose a blind rating ("1 slepa ocena, dawaj").
The rule below is fixed before the set is built and before anyone sees it. It is S-20 step 1b's
gate rule (`context/archive/2026-11-03-cloud-classical-denoise/evaluations/step1b/gate.md`), with
`maxim-gamma` (MAXIM "Image Denoising" through 1024 tiles, then Local's gamma LUT) as the
treatment:

- **Pairs.** 16 pairs: each of the eight tuning photos once against `control-full` (Local gamma,
  no denoise) and once against real Local. The original is shown with each pair. The MAXIM side
  and the pair order are drawn with `secrets`. The images are metadata-free PNGs with stored
  deflate, so file size does not name a side.
- **Verdict.**
  - BLOCKED if any pair lacks a quality answer or a fidelity level on either side, if any side is
    `uncertain`, or if a significant or severe level lacks a crop or a reason.
  - FAIL if MAXIM wins fewer than 6 of 8 pairs against `control-full` (a win is MAXIM preferred,
    slightly or clearly).
  - FAIL if MAXIM's worst fidelity on any photo, across both of its pairs, is significant or severe.
  - PASS otherwise. The Local pairs count only through fidelity; their quality answers are
    diagnostic.
- **Viewer.** The S-20 viewer is reused unchanged:
  `context/archive/2026-11-03-cloud-classical-denoise/references/compare-s20.html?set=<set_id>`.
  Builder and rule: `scripts/spikes/maxim-blind.py`.
- **Cost.** No new paid calls. The set uses outputs already made.
