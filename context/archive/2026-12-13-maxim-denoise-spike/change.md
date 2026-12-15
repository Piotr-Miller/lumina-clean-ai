---
change_id: maxim-denoise-spike
title: "Spike: does MAXIM on Replicate denoise night photos without losing faint stars"
status: archived
outcome: completed
created: 2026-12-13
updated: 2026-12-15
archived_at: 2026-12-15T19:29:05Z
archive_commit: 88e5f80
sync: none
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

2026-12-14: the owner rated the set blind. The gate came out **FAIL**: 5 of 8 wins against
`control-full` (6 required) and a significant fidelity loss on S17-05
(`evaluations/gate.md`; write-up in `research.md`, "Blind gate").

2026-12-14, after the gate result (the owner's stance, recorded after the verdict, so it does not
change it): "remis to nie porazka, maxim ma zastapic Bread", and "gpt-2.6 nie usuwamy tylko
bedziemy operowac w admin panelu jaki silnik jest na stronie". Counting ties as not-worse gives
7 of 8 against `control-full`; the S17-05 significant fidelity rating still fails the rule. The
goal is MAXIM as the Replicate path in place of Bread, next to GPT-Image-2.6 Sunburst, with the
active path chosen in `/admin/cloud`. This gate did not compare MAXIM with Bread.

2026-12-14, second blind gate, MAXIM against Bread. The owner chose it ("Blind MAXIM vs Bread"),
with Bread's size, both Bread settings ("Dwa podejscia 1 i 2") and the rule below. The rule is
fixed before any Bread call is made and before the set is built:

- **Treatment.** `maxim-gamma`, the full-frame outputs already made, downscaled with Lanczos to
  the exact size of that photo's Bread output (Bread caps the long edge at 1536 px). The original
  is shown at the same size.
- **References.** Bread, pinned version `057a4e07…`, on the app's upload input (an EXIF-oriented
  photo is first redrawn upright to an sRGB JPEG at quality 0.92, as the app does since
  2026-10-25):
  - `bread-auto`: the app's Cloud Auto gamma and strength (`recommendParams`, S-17 offline
    harness), then the client chroma post-pass (`denoiseChroma`) without the final JPEG
    re-encode;
  - `bread-fixed`: gamma 1.0, strength 0.05, no post-pass.
- **Pairs.** 16: each of the eight tuning photos once against each Bread arm. The MAXIM side and
  the pair order are drawn with `secrets`; metadata-free PNGs with stored deflate.
- **Verdict.**
  - BLOCKED on the same conditions as the first gate (a missing answer or level, `uncertain`, a
    significant or severe level without a crop or a reason).
  - FAIL if, against either Bread arm, MAXIM is preferred or tied on fewer than 6 of 8 photos.
    A tie counts as not a loss.
  - FAIL if MAXIM's worst fidelity on any photo, across both of its pairs, is significant or
    severe.
  - PASS otherwise. Each arm's count is reported; the overall PASS needs both.
- **Cost.** At most three Bread calls (S17-05 at Auto 1.5 / 0.1333 and at 1.0 / 0.05; S17-06 at
  1.0 / 0.05 on the upright redraw, which is also its Auto value). About $0.0011 a call; cap
  $0.01. Every other Bread output is reused from S-17 (`test-photos/private/s17/direct/`).

2026-12-14, 23:32: the owner rated the second set blind. The gate came out **PASS**. MAXIM was preferred or tied against `bread-auto` on 8 of 8 photos, and against `bread-fixed` on 8 of 8. Its fidelity was none in all 16 pairs. Bread's side was rated significant or severe in 15 of 16 pairs, almost always as over-brightening. The details are in `evaluations/gate2.md`, and the write-up is in `research.md`, "Blind gate 2". The first gate's FAIL stands. Neither gate isolates MAXIM's denoise from Local's gamma against Bread, and the full-size S17-05 loss is unresolved.
