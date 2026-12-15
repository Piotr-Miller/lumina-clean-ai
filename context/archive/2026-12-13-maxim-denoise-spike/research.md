# Research: maxim-denoise-spike

2026-12-13. No codebase research was run for this change; the blocking question was external.
Spikes below.

## Spike: does MAXIM "Image Denoising" on Replicate cut noise on S17-03 and S17-04 without losing the faint stars NLM and wavelet lost? (2026-12-13, 21:10)

Run on 2026-12-13 against `google-research/maxim` on Replicate (version `494ca4d5…`), with 1024 × 1024
full-resolution crops of S-20's decoded sRGB inputs for S17-03 and S17-04. The comparison uses
S-20's own arms: `control-full` (Local gamma, no denoise), NLM k1.0 and wavelet k1.5 (the frozen
k values), and the real Local reference.

**What the previous source said.** There was no prior claim about MAXIM in `context/`. The spike
tests two prior findings:

- `context/archive/2026-09-28-cloud-model-comparison/evaluations/outcome.md:37`: "**Denoising alone does not beat Local here.** NAFNet lost to its own control twice, with and without an exposure curve." (S-19 outcome, 2026-11-03)
- `context/archive/2026-11-03-cloud-classical-denoise/evaluations/step1b/gate.md:26`: "S17-03, wavelet side vs control-full: x 2608, y 1024, 304×274 — Najsłabsze gwiazdy znikają lub rozmywają się w smugi, ziarnista faktura nieba i gruntu wygładzona do plastycznych plam (efekt akwareli)." (S-20 step 1b gate, archived 2026-11-15)

**Documentary half.**

- **Price and hardware** — "This model costs approximately $0.062 to run on Replicate, or 16 runs per $1."; "runs on Nvidia T4 GPU hardware."; "Predictions typically complete within 5 minutes." (https://replicate.com/google-research/maxim, read 2026-12-13)
- **One version, from 2022** — the API reports `latest_version.created_at` "2022-04-23T08:38:19.696068Z", `cog_version` "0.2.0" and `run_count` 580544 (`GET https://api.replicate.com/v1/models/google-research/maxim`, read 2026-12-13 with a Replicate token)
- **Modes** — the input `model` enum is "Image Denoising", "Image Deblurring (GoPro)", "Image Deblurring (REDS)", "Image Deblurring (RealBlur_R)", "Image Deblurring (RealBlur_J)", "Image Deraining (Rain streak)", "Image Deraining (Rain drop)", "Image Dehazing (Indoor)", "Image Dehazing (Outdoor)", "Image Enhancement (Low-light)", "Image Enhancement (Retouching)" (same API read, 2026-12-13)
- **Training data per mode** — `"Image Denoising": get_params("checkpoints/denoising-SIDD/checkpoint.npz")`, `"checkpoints/enhancement-LOL/checkpoint.npz"` (Low-light) and `"checkpoints/enhancement-FiveK/checkpoint.npz"` (Retouching) (https://raw.githubusercontent.com/google-research/maxim/main/maxim/predict.py, read 2026-12-13)
- **Input handling** — the predictor reads `Image.open(str(image)).convert("RGB")`, so it ignores ICC and EXIF orientation. It pads by "# padding images to be multiplies of 64" and crops back, then writes `output.png` (same file, read 2026-12-13)
- **Code licence** — "Apache License, Version 2.0" (https://raw.githubusercontent.com/google-research/maxim/main/LICENSE, read 2026-12-13). The licence of the weights was not checked.
- **Billing** — "Nvidia T4 GPU gpu-t4 $ 0.000225 /sec"; "public models, you only pay for the time it takes to process your request." (https://replicate.com/pricing, read 2026-12-13)

**Empirical half.** Spend: $0.0276 of the owner's $0.50 cap. The ledger is
`test-photos/private/maxim-spike/ledger.jsonl` (gitignored), and every call was reserved at
$0.0945 before any network access.

```
set -a; . ~/.config/lumina-s19.env; set +a
python3 scripts/spikes/maxim-denoise.py run        # 4 paid calls
python3 scripts/spikes/maxim-denoise.py analyze    # free: metrics.json and comparison sheets
python3 test-photos/private/maxim-spike/unmatched.py   # free: original signal under the new dots (gitignored copy)
```

- **Replicate's Cloudflare blocks urllib's default User-Agent.** Two create attempts on
  `POST /v1/predictions` came back as a non-JSON body and then as `HTTP 403: 'error code: 1010\n'`.
  `GET /v1/predictions` listed no prediction of version `494ca4d5`, so both were recorded at $0.
  The upload to `/v1/files` passed without the header. Sending `User-Agent: lumina-spike/1.0` fixed it.
  On 2026-10-30, S-19's `scripts/s19/feasibility.py` called the same endpoint without a User-Agent,
  so any later Replicate script needs the header.
- **The calls:**

  | Call              | Processing | Wall time            | Cost    |
  | ----------------- | ---------- | -------------------- | ------- |
  | `denoise-S17-03`  | 63.3 s     | 282.0 s (cold start) | $0.0142 |
  | `denoise-S17-04`  | 25.7 s     | 28.1 s               | $0.0058 |
  | `lowlight-S17-04` | 16.8 s     | 18.7 s               | $0.0038 |
  | `retouch-S17-04`  | 17.0 s     | 19.6 s               | $0.0038 |

  Every output is a 1024 × 1024 RGB PNG with no ICC profile.

- **S17-03, pre-gamma noise and point sources** (`metrics.json`). Noise σ is `estimate_sigma` in 8-bit units.
  Peaks are DoG(1, 3) maxima at 5σ or more in the decoded crop: 1067 peaks, 623 of them at 5–10σ.
  Retention is the peak amplitude after denoising divided by the amplitude before it.

  | Arm               | Noise σ  | 5–10σ: median retention | 5–10σ: lost (<0.5) | 10–30σ: retention | ≥30σ: retention |
  | ----------------- | -------- | ----------------------- | ------------------ | ----------------- | --------------- |
  | decoded (control) | 13.57    | 1.00                    | 0 / 623            | 1.00              | 1.00            |
  | NLM k1.0          | 2.08     | 0.04                    | 623 / 623          | 0.10              | 1.00            |
  | wavelet k1.5      | 0.51     | 0.45                    | 447 / 623          | 0.64              | 0.83            |
  | **MAXIM denoise** | **0.45** | **0.52**                | **276 / 623**      | **0.63**          | **0.69**        |

  The 5–10σ band can also hold noise peaks, so its retention is a proxy, not a star count.

- **MAXIM adds dots.** At 5σ of its own noise it shows 2309 point sources. 1261 of them have no
  decoded peak within 3 px (wavelet: 681, NLM: 57). At those 1261 places the decoded DoG reaches a
  median of 3.61σ, while random places reach 1.03σ. 74 % of the dots reach 3σ or more, against 7 % of
  random places. Most of the new dots therefore sit on real but weak signal. About 26 % (≈ 330) sit
  below 3σ, which points to noise that MAXIM turned into star-like dots.
- **What the agent saw** (not a rating):
  - **S17-03:** MAXIM gives the cleanest sky of all arms and shows more faint dots than wavelet or NLM. The stars become soft, round, enlarged blobs rather than sharp points, and bright stars are dimmer.
  - **S17-04:** after gamma, MAXIM denoise is almost indistinguishable from the control. The decoded crop's noise is σ 0.35, so the phone had already denoised it.
  - **Low-light (LOL):** blows out the pediment, dentils and column capitals to white, lifts the sky to a blotchy grey and puts a halo on the flag.
  - **Retouching (FiveK):** leaves a noisier sky with a red and black fringe and no visible gain.
  - Sheets: `test-photos/private/maxim-spike/sheet-S17-03-stars-2x.png`, `sheet-S17-03-full-1x.png`, `sheet-S17-04-flag-2x.png`, `sheet-S17-04-full-1x.png` (gitignored).

**Not yet checked:**

- **Full frames.** A 12 MP frame is about 9.4× the crop: run time and memory on a 16 GB T4 are unknown.
- **Other photos.** Six of the eight tuning photos are untested, and S17-04 carries almost no noise.
- **Owner rating.** There is no owner rating, blind or otherwise.
- **Star shape.** The size and shape of stars (FWHM) were not measured, only their amplitude.
- **Deployed code.** The 2022 image may differ from today's `predict.py` on GitHub main.
- **Weights licence.** The licence of the weights was not checked.
- **JPEG input.** Production would send JPEG; the spike sent PNG.
- **Local's own blur.** The arms follow S-20's design, so Local's blur stage is not in them.

**What this settles:** No — MAXIM's SIDD denoiser does not keep the faint stars. It removes noise best
(σ 13.57 → 0.45) and loses fewer faint points than wavelet (276 against 447 of 623). It still roughly
halves their amplitude, dims bright stars by about 31 %, rounds stars into soft blobs and turns some
noise into dots. That is the same trade-off that sank S-20, only a little better, which confirms
S-19's "Denoising alone does not beat Local here" for one more model on this crop. The Low-light and
Retouching modes Gemini recommended make S17-04 worse. Whether that is enough to stop, or worth a
blind gate on full frames, is the owner's call (`/rune-frame maxim-denoise-spike`).

## Spike: on full frames of all eight tuning photos, does MAXIM "Image Denoising" keep faint points and fine detail better than wavelet k1.5? (2026-12-13, 23:15)

Run on 2026-12-13 against the same `google-research/maxim` version and mode as above. The inputs were the full decoded sRGB frames of the eight S-20 tuning photos (S17-01 … S17-07 and S17-21), run as 1024 × 1024 tiles. Arms and metrics are the same as in the crop spike, but computed on whole frames.

**What the previous source said.**

- `context/changes/maxim-denoise-spike/research.md:93`: "**What this settles:** No — MAXIM's SIDD denoiser does not keep the faint stars." The same section listed **Full frames** and **Other photos** under Not yet checked (`research.md:84-85`). (Crop spike above, 2026-12-13.)
- `context/archive/2026-09-28-cloud-model-comparison/evaluations/outcome.md:37`: "**Denoising alone does not beat Local here.**" (S-19 outcome, 2026-11-03)

**Documentary half.**

- **One pass, no tiling.** The predictor reads the whole image, pads it with "# padding images to be multiplies of 64" and runs `preds = model.apply({"params": flax.core.freeze(params)}, input_img)` once on the padded image (https://raw.githubusercontent.com/google-research/maxim/main/maxim/predict.py, read 2026-12-13). Neither that file nor the model page gives a maximum input size.
- **Hardware.** "runs on Nvidia T4 GPU hardware." (https://replicate.com/google-research/maxim, read 2026-12-13)

**Empirical half.**

Spend for the whole change is $0.9657 of the owner's $1.20 cap. Of that, $0.9381 belongs to this section: one failed full-frame call ($0.0062) and 165 tiles ($0.9319). The ledger holds 172 reservations and 172 results, and none is open. Calls ran 20:01–22:00 UTC.

```
set -a; . ~/.config/lumina-s19.env; set +a
python3 scripts/spikes/maxim-denoise.py tiles S17-03                  # 12 tiles, paid
python3 scripts/spikes/maxim-denoise.py tiles S17-01 S17-02 S17-04 S17-05 S17-06 S17-07 S17-21   # 153 tiles, paid
python3 scripts/spikes/maxim-denoise.py analyze-full                  # free: metrics-full.json, maxim-gamma arm, sheets
python3 test-photos/private/maxim-spike/star_colour.py <id>           # free, per photo (gitignored copy)
```

- **A whole frame does not fit on the T4.**
  - One call on the whole S17-03 frame (3840 × 2560, 9.8 MP) failed after 27.5 s of processing: `RESOURCE_EXHAUSTED: Out of memory while trying to allocate 1258291200 bytes`.
  - XLA reported 3.52 GiB already allocated, including two 1.17 GiB `f32[1,256,38400,32]` parameter buffers.
  - The call cost $0.0062.
  - The runner now refuses `full-*` calls and points to `tiles`.
- **Tiling.**
  - Tiles are 1024 px, stepped every 960 px (at least 64 px of overlap), with the last tile flush to the frame edge. Overlaps are blended with a separable linear ramp over 64 px.
  - There were 165 tiles in all, 12 to 35 per photo.
  - Processing time per tile: median 24.2 s, maximum 65.4 s. Wall time: median 26.6 s, maximum 285.7 s (a cold start).
  - A tile costs about $0.0056. A photo costs $0.068 (S17-02, 8.5 MP) to $0.188 (S17-21, 24 MP), against the model page's "approximately $0.062" per run.
- **Seams.**
  - Neighbouring tiles agree in their shared strips. The largest mean offset in any overlap is 1.07 levels (S17-03), and each photo's median mean |difference| is 0.21–0.92 levels.
  - Tile context does change the output: on S17-03 the tiled frame differs from the single-call crop by a mean |difference| of 0.87, p99 5 and max 33.
  - No seam was visible in the overview sheets that were looked at: S17-03, S17-07 and S17-21.
- **Noise and point retention** (`metrics-full.json`; pre-gamma, whole frame).
  - Noise σ is `estimate_sigma` in 8-bit units.
  - "Faint" means the decoded frame's DoG peaks at 5–10σ. "Lost" means retention below 0.5.
  - On frames without stars the peaks are fine detail: texture, edges and lamps.

  | Photo  | Noise σ: decoded / MAXIM / wavelet | Faint peaks | Faint lost: MAXIM / wavelet / NLM | Faint median retention: MAXIM / wavelet | ≥30σ retention: MAXIM / wavelet |
  | ------ | ---------------------------------- | ----------- | --------------------------------- | --------------------------------------- | ------------------------------- |
  | S17-01 | 1.856 / 0.284 / 0.552              | 3 252       | 271 / 0 / 467                     | 0.747 / 0.787                           | 0.805 / 0.949                   |
  | S17-02 | 1.031 / 0.438 / 0.593              | 11 992      | 1 294 / 0 / 1 502                 | 0.702 / 0.877                           | 0.840 / 0.971                   |
  | S17-03 | 7.924 / 0.512 / 0.422              | 10 728      | 5 549 / 4 454 / 5 458             | 0.489 / 0.524                           | 0.798 / 0.853                   |
  | S17-04 | 0.321 / 0.253 / 0.321              | 3 589       | 0 / 0 / 0                         | 0.879 / 1.000                           | 0.903 / 1.000                   |
  | S17-05 | 0.568 / 0.307 / 0.560              | 9 481       | 77 / 0 / 5                        | 0.793 / 0.999                           | 0.904 / 1.000                   |
  | S17-06 | 0.338 / 0.241 / 0.338              | 20 955      | 14 / 0 / 0                        | 0.855 / 1.000                           | 0.892 / 1.000                   |
  | S17-07 | 0.494 / 0.298 / 0.488              | 21 564      | 933 / 0 / 659                     | 0.648 / 0.998                           | 0.880 / 1.000                   |
  | S17-21 | 2.569 / 0.301 / 0.848              | 15 454      | 8 121 / 0 / 518                   | 0.488 / 0.829                           | 0.870 / 0.979                   |

- **MAXIM smooths every frame to σ 0.24–0.51, whatever the input noise.**
  - **Phone-cleaned frames.** On S17-04, S17-05, S17-06 and S17-07 (decoded σ 0.32–0.57), wavelet k1.5 left detail untouched (retention ≥ 0.998). MAXIM removed 12–35 % of the fine-detail amplitude there.
  - **Faint and bright retention.** MAXIM's faint and ≥30σ retention is below wavelet's on all eight photos.
  - **S17-21 is the worst case.** MAXIM lost 8 121 of 15 454 faint points; wavelet lost none.
  - **Noise.** MAXIM has the lowest noise on seven of eight photos. The exception is S17-03, where wavelet reaches 0.422.
- **Colour of bright points** (`star-colour-<id>.json`; peaks at 15σ or more; L1 shift of the local-background-subtracted chromaticity from decoded).

  | Photo  | ≥15σ peaks | Median shift: MAXIM / wavelet / NLM | Bluish kept bluish: MAXIM / wavelet / NLM |
  | ------ | ---------- | ----------------------------------- | ----------------------------------------- |
  | S17-01 | 1 137      | 0.053 / 0.011 / 0.005               | 202 / 212 / 208 of 212                    |
  | S17-02 | 11 412     | 0.032 / 0.001 / 0.007               | 215 / 413 / 388 of 415                    |
  | S17-03 | 7 209      | 0.022 / 0.010 / 0.006               | 670 / 720 / 808 of 881                    |
  | S17-04 | 6 375      | 0.013 / 0.000 / 0.005               | 3 / 4 / 3 of 4                            |
  | S17-05 | 9 645      | 0.022 / 0.000 / 0.006               | 530 / 647 / 612 of 649                    |
  | S17-06 | 21 836     | 0.016 / 0.000 / 0.005               | 4 775 / 5 562 / 5 473 of 5 562            |
  | S17-07 | 3 389      | 0.037 / 0.000 / 0.008               | 989 / 1 051 / 1 046 of 1 052              |
  | S17-21 | 3 414      | 0.034 / 0.004 / 0.003               | 201 / 294 / 294 of 296                    |

  MAXIM shifts colour the most on all eight photos. On S17-02, about half of the bluish points stop being bluish.

- **Shadows get darker.** Deep shadows are pixels where the decoded frame's 15 px mean luma is below 16.
  - Before gamma, MAXIM's shadow mean is 0.39–1.03 levels below decoded in each channel. The one exception is S17-06's red channel (+0.24), on a frame that is only 0.2 % shadow. Wavelet stays within 0.13 level.
  - After Local gamma, shadow luminance drops 2.9 % (S17-06) to 17.2 % (S17-05). On S17-07, where shadows cover 69 % of the frame, it drops 11.3 %.
  - Blue drops most: on S17-07 from 9.5 to 4.8 and on S17-01 from 8.5 to 4.0 (8-bit, after gamma).
- **New dots.** MAXIM shows 1 334–16 285 points per frame that have no decoded peak within 3 px. The worst are S17-07 (16 285, wavelet 497) and S17-21 (13 656, wavelet 6 354). Each arm is thresholded at 5σ of its own DoG noise, and MAXIM's is the lowest, so this count is a pointer for the eye, not proof.
- **What the agent saw** (not a rating), on the most-changed 512 px window at 2× and on the overviews:
  - **S17-01 (aurora):** the sky is clean, but stars become larger, soft round discs, and the yellow star turns whitish.
  - **S17-02 (frosted ground in torchlight):** the ground's grain becomes a smooth, painted surface, and the dark patches smear. Wavelet looks like the control.
  - **S17-03:** blue stars become white or cream blobs.
  - **S17-04 (facade):** almost the same as the control.
  - **S17-05 (foliage near black):** fine twigs become soft round dots, and the gaps between them go blacker.
  - **S17-06 (leaves):** leaf edges are slightly softer.
  - **S17-07 (street, neon):** coats and doorways are visibly darker in the overview. In the most-changed window, a noisy red-brown shadow becomes a smooth green-tinted area with dots.
  - **S17-21 (star trails over mountains):** the overview looks like the control. At 2× the sky is smoothest, but it carries pale dots the control does not show, blotchy blue-purple patches and soft trails.
  - Sheets: `test-photos/private/maxim-spike/full-sheet-<id>-most-changed-2x.png`, `full-sheet-<id>-overview.png` and `full-sheet-S17-03-stars-2x.png`. Arm: `test-photos/private/maxim-spike/arms/maxim-gamma/<id>.png`. All are gitignored.

**Not yet checked:**

- **Owner rating.** There is no owner rating, blind or otherwise. Everything above is metrics and the agent's look.
- **Local's own blur.** Local's blur stage is not in any arm, as before.
- **Star shape.** Star size and shape (FWHM) were not measured.
- **Tile size.** Only 1024 tiles were tried. More context per tile changes the output, so a larger tile might change these numbers.
- **Seams on the other photos.** Seams were checked by eye on three of the eight overviews; the other five rest on the overlap numbers only.
- **Carried over from the crop spike.** The weights licence, whether the deployed image matches GitHub main, and JPEG input all remain unchecked.

**What this settles:** No. On full frames of all eight tuning photos, MAXIM's SIDD denoiser:

- keeps less faint and bright point amplitude than wavelet k1.5 on every photo;
- shifts the colour of bright points more than both S-20 arms;
- darkens shadows by 3–17 % after gamma;
- loses half the faint points on S17-21.

Its one gain is the lowest noise on seven of eight photos. Using it would also need tiling, since one T4 call cannot hold a 9.8 MP frame, at about $0.07–0.19 a photo. This confirms the crop spike and S-19's "Denoising alone does not beat Local here". Whether to close MAXIM or still run a blind owner gate on the `maxim-gamma` arm is the owner's call (`/rune-frame maxim-denoise-spike`).

## Blind gate: rating blind, does the owner prefer `maxim-gamma` to `control-full` on at least 6 of 8 tuning photos, with no significant or severe fidelity loss? (2026-12-14, 19:50)

The owner rated the sealed 16-pair set `maxim-gate-1` in the S-20 viewer. The rule is the one fixed in `change.md` before the set was built (2026-12-13, "1 slepa ocena, dawaj").

**What the previous source said.** `context/changes/maxim-denoise-spike/research.md:195`: "**Owner rating.** There is no owner rating, blind or otherwise. Everything above is metrics and the agent's look." (Full-frame spike above, 2026-12-13.) The closest earlier gate is S-20 step 1b: `context/archive/2026-11-03-cloud-classical-denoise/evaluations/step1b/gate.md:3`: "**Verdict: FAIL.** Wins against `control-full`: 4 of 8 (6 required)." (2026-11-15.)

**Empirical half.**

```
python3 scripts/spikes/maxim-blind.py gate --set maxim-gate-1 --export <owner's download>/maxim-gate-1-ratings.json
```

- **Identity.** The seal in `evaluations/gate-sealed.md` (commit 60bb8be on master, made before rating) matched the manifest digest `1fea4221…3f83` and the key `e3b40813…d939`. The export covers all 16 pairs, rated 2026-12-14, with no `uncertain` answer.
- **Verdict: FAIL** (exit 1), on both counts. Full table: `evaluations/gate.md`. Owner's export: `evaluations/gate-ratings.json`.
  - **Wins.** MAXIM won 5 of 8 pairs against `control-full`; 6 were required. It won S17-01, S17-02, S17-03, S17-07 and S17-21, all slightly. S17-04 and S17-06 were ties. On S17-05 the control was slightly preferred.
  - **Fidelity.** On S17-05 the MAXIM side against `control-full` was rated significant: crop x 19, y 26, 1220×1934, on a 3072×4080 frame. The reason, verbatim: "niebo wyglada w b zle". The same MAXIM image in its Local pair was rated none. The rule counts the worse of the two.
- **Local pairs (diagnostic).** MAXIM was preferred on five: clearly on S17-01, slightly on S17-02, S17-03, S17-07 and S17-21. S17-04 and S17-06 were ties. Local was slightly preferred on S17-05. No reference side was rated worse than minor; the only minor was `control-full` on S17-05.
- **The blind preference does not follow the faint-point metrics.** The full-frame spike measured MAXIM losing 8 121 of 15 454 faint points on S17-21, and about half of S17-02's bluish stars stopped being bluish. The owner still preferred MAXIM slightly on both photos and rated its fidelity none.
- **Against S-20's wavelet gate.** MAXIM had one more win (5 against 4) and fewer photos with any fidelity loss in the Worst column: one (significant), against wavelet's four (one significant, three minor). The significant loss moved from S17-03's faint stars (wavelet) to S17-05's sky (MAXIM).
- **Cost.** No paid calls. The ledger still has 345 rows; the spike's total stays $0.9657 of the $1.20 cap.

**Not yet checked:**

- **Rater consistency.** One rater, one session, no repeat. The S17-05 MAXIM image got "significant" in one pair and "none" in the other.
- **Other settings.** Only 1024 tiles were tried. A blend of MAXIM with decoded, or any other strength, was not tried.
- **Carried over from the full-frame spike.** Local's blur, star FWHM and the weights licence remain unchecked.

**What this settles:** MAXIM "Image Denoising" through 1024 tiles fails the pre-registered S-20 gate: 5 of 8 wins against `control-full` (6 required), and a significant fidelity loss on S17-05's sky. It came closer than S-20's wavelet arm (4 of 8), but a FAIL by the same rule. Closing MAXIM, or opening a new change for a variant, is the owner's call.

## Blind gate 2: rating blind at Bread's size, is `maxim-gamma` preferred or tied against Bread on at least 6 of 8 tuning photos per Bread arm, with no significant or severe MAXIM fidelity loss? (2026-12-14, 23:32)

The owner rated the sealed 16-pair set `maxim-bread-gate-1` in the S-20 viewer. The rule is the one fixed in `change.md` before any Bread call was made and before the set was built (2026-12-14, "Blind MAXIM vs Bread", "Dwa podejscia 1 i 2").

**What the previous source said.** `context/changes/maxim-denoise-spike/change.md:56`: "This gate did not compare MAXIM with Bread." (2026-12-14, after the first gate.) The first gate's FAIL: `context/changes/maxim-denoise-spike/evaluations/gate.md:3`: "**Verdict: FAIL.** Wins against `control-full`: 5 of 8 (6 required)." (2026-12-14.)

**Empirical half.**

```
python3 scripts/spikes/maxim-bread-blind.py gate --set maxim-bread-gate-1 --export <owner's download>/maxim-bread-gate-1-ratings.json
```

- **Identity.** The script checked the manifest and the key against `evaluations/gate2-sealed.md` (commit b8cfb08 on master, made before rating): digest `66790a4e…6807`, key `14c1f134…719f`. The export names the same set and digest, was rated 2026-12-14 and covers all 16 pairs. The run did not stop as BLOCKED, so no answer was missing or `uncertain`, and every significant or severe level has a crop and a reason.
- **Verdict: PASS** (exit 0). Full table: `evaluations/gate2.md`. Owner's export: `evaluations/gate2-ratings.json`.
  - **Quality.** MAXIM was preferred or tied on 8 of 8 photos against `bread-auto` and 8 of 8 against `bread-fixed` (6 required for each). Of the 16 answers, 15 were `maxim-clear` and one was `maxim-slight` (S17-03 against `bread-fixed`). There were no ties.
  - **Fidelity.** MAXIM's side was rated none in all 16 pairs. That includes S17-05, whose MAXIM image was rated significant in the first gate at full size.
- **Bread's fidelity.** 15 of the 16 Bread sides were rated significant or severe. Both severe ratings were `bread-auto`, on S17-01 and S17-21. The one exception was `bread-fixed` on S17-03, rated minor. Of the 15 reasons, 12 read "za mocno rozjaśnione". The other three are "Niebo rozjaśnione" (S17-03, auto), "inny kolor nieba" (S17-04, auto) and "wyglada zle" (S17-05, fixed).
- **Side placement.** MAXIM was drawn as B in 10 pairs and as A in 6. It won from both sides.
- **Exposure, measured on the shown images.** Mean luma, 0–255, Rec. 709 weights on the sRGB values, at the shown size:

  | Photo  | original | maxim-gamma | bread-auto | bread-fixed |
  | ------ | -------- | ----------- | ---------- | ----------- |
  | S17-01 | 51.1     | 75.8        | 211.0      | 129.6       |
  | S17-02 | 86.9     | 90.8        | 162.9      | 155.3       |
  | S17-03 | 69.9     | 83.7        | 142.6      | 114.5       |
  | S17-04 | 55.3     | 58.8        | 124.6      | 109.1       |
  | S17-05 | 51.4     | 72.2        | 200.3      | 122.8       |
  | S17-06 | 95.1     | 94.8        | 155.5      | 155.5       |
  | S17-07 | 24.4     | 47.7        | 210.3      | 100.1       |
  | S17-21 | 26.6     | 60.9        | 221.5      | 127.8       |
  | median | 53.3     | 74.0        | 181.6      | 125.3       |

  Bread is brighter than the original on every photo, even at gamma 1.0. The share of pixels with V ≥ 0.90 rises from 2.3% to 77.1% on S17-01 under `bread-auto`, and to 66.6–83.4% on S17-05, S17-07 and S17-21. `maxim-gamma` stays within 0.5 to 3.4 percentage points of the original.

- **Cost.** Three Bread calls, made before the set was built. The predict times were 2.01, 1.78 and 3.38 s, 7.17 s in all. At the T4 list rate of $0.000225/s (`context/archive/2026-09-13-bread-unit-cost-verification/change.md:26`) that comes to about $0.0016, within the $0.01 cap. The rating itself made no paid calls. The full-frame MAXIM spend stays $0.9657 of the $1.20 cap.

**Not yet checked:**

- **What wins: the denoise or the exposure.** The treatment carries Local's gamma LUT, and nearly every Bread loss was given as over-brightening. The set had no `control-full` (Local gamma, no denoise) arm against Bread, so it does not show that MAXIM's denoise is what beats Bread. The only direct measure of the denoise is the first gate: against `control-full`, MAXIM won 5 pairs, tied 2 and lost 1, all slightly.
- **Full-size fidelity.** This gate was shown at Bread's size (long edge 1536 px, half or less of the full frame). The first gate's significant loss on S17-05's sky was at 3072×4080, and this gate does not cover that size. If a MAXIM path delivers full frames, S17-05 is still unresolved.
- **Rater consistency.** One rater, one session, no repeat.
- **Production details.** `bread-auto` skipped the browser's final JPEG re-encode. The Bread inputs were reproduced offline, not taken from the app.
- **Sunburst.** GPT-Image-2.6 Sunburst, the active production path, was not in this set.
- **Carried over.** MAXIM was tried only through 1024 tiles. Local's blur, star FWHM and the weights licence remain unchecked.

**What this settles:** At Bread's output size, the owner, rating blind, preferred `maxim-gamma` to Bread on all eight tuning photos, against both the app's Cloud Auto settings and gamma 1.0 / strength 0.05, with no MAXIM fidelity loss. That passes the pre-registered rule. It does not show that MAXIM's denoise, rather than Local's exposure, is what beats Bread, and it does not clear the full-size S17-05 loss from the first gate.
