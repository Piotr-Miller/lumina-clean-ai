# Frame Brief: which MAXIM recipe the Cloud AI path should deliver

> Framing step before /rune-plan. This document captures what is _actually_
> at issue, separated from what was initially assumed.

## Reported Observation

Which MAXIM recipe should the Cloud AI path deliver? The facts it rests on:

- **Gate 2 PASS, 8/8 against both Bread arms.** The rated `maxim-gamma` was made from 1024 tiles over the full frame, then Local Auto's gamma, then a Lanczos downscale to 1536 px. 12 of the 15 reasons given against Bread's side read "za mocno rozjaśnione" (`context/archive/2026-12-13-maxim-denoise-spike/research.md:240-268`).
- **Gate 1 FAIL.** Against Local's gamma alone (`control-full`) at full size, MAXIM won 5 of 8, all slightly. S17-05's sky was rated significant (`…/research.md:225-226`).
- **Spike B.** One call holds 1536 × 1152: 28 s of processing warm, 460 s end to end cold. A 9.8 MP frame does not fit (`research.md`, "Spike: does one MAXIM … call … hold a 1536 × 1152 frame").

**Observed / inferred**:

- **Observed:** the owner's blind ratings and reasons, the measured brightness of the shown images, the out-of-memory error at 9.8 MP, and spike B's timings.
- **Inferred, never measured:**
  - that MAXIM's denoise, rather than the gamma, is what beat Bread;
  - that a "downscale first, then MAXIM" recipe gives what was rated;
  - that tiling can be orchestrated in the Edge Function.

## Initial Framing (preserved)

- **User's stated cause or approach.** MAXIM is what beats Bread: "remis to nie porazka, maxim ma zastapic Bread" (owner, 2026-12-14, `change.md` Notes).
  - The change lists "tiling orchestration in the Edge Function (one T4 call cannot hold a 9.8 MP frame; 1024 tiles, about $0.07–0.19 a photo)".
  - The output size is left open as "Bread's 1536 cap vs full frame".
  - It plans a "Local gamma LUT applied after MAXIM (gate 2 does not isolate the denoise from the gamma)".
- **User's proposed direction.** Add MAXIM as the Replicate Cloud AI path in `/admin/cloud`, in place of Bread and next to GPT-Image-2.6 Sunburst, which stays.

## Dimension Map

The observation could originate at any of these dimensions:

1. **What the gate-2 PASS measured: the denoise or the exposure.** If Local Auto's gamma carries the win and Bread lost to its own over-brightening, the gamma is the load-bearing part of the recipe. MAXIM's contribution at Bread's size would then be what gate 1 measured, a slight one. ← initial framing assumes MAXIM carries it
2. **Whether the rated recipe transfers to a shape that can be delivered.**
   - The rated recipe is full-frame tiles → gamma → downscale.
   - A single call means downscale → MAXIM → gamma.
   - Downscaling averages noise away before MAXIM ever sees it.
3. **Where the work runs.**
   - The framing puts tile orchestration in the Edge Function.
   - The Edge Function has 150 s of wall clock and one prediction id per job.
   - A cold call took 460 s, and one photo is 12–35 tiles. ← initial framing

## Hypothesis Investigation

| Hypothesis                                                                        | Falsifier (what would kill it)                                                                                                                                            | Evidence                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | Verdict         |
| --------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------- |
| **D1, alternative:** the gate-2 margin is carried by exposure, not by the denoise | At Bread's size, `maxim-gamma` would differ from gamma alone about as much as from Bread, or Bread's brightness would match. **Not found.**                               | All eight photos at gate 2's exact sizes, using the same Lanczos shrink as `maxim-bread-blind.py:136-138`. **Brightness:** gamma alone vs `maxim-gamma` differs by at most 2.0 luma; Bread is 1.6–4.4× brighter. **Distance:** \|`maxim-gamma` − gamma alone\| is 1.2–4.0 on 0–255; \|`maxim-gamma` − `bread-auto`\| is 60–160, 16–75× larger. **Reasons:** 12 of 15 read "za mocno rozjaśnione". **Inverse check holds:** the closest exposure, S17-03 against `bread-fixed` (1.37×), gave the gate's only `maxim-slight` and the only Bread side rated minor. | STRONG          |
| **D1, initial framing:** MAXIM's denoise is what beat Bread                       | Gamma alone (`control-full`) tying or beating Bread would kill it. **Not tested: no such arm exists.**                                                                    | **For:** MAXIM is measurably less grainy than gamma alone at Bread's size on S17-01, -03, -05, -07 and -21. Grain went 2.20→0.72, 3.49→0.83, 3.34→1.74, 2.47→1.26 and 2.49→1.17; on S17-04 and -06 it barely changed. Gate 1 rated MAXIM over gamma alone 5 of 8, all slightly. **Against:** gate 2 holds no comparison that isolates it.                                                                                                                                                                                                                       | WEAK            |
| **D2:** the deliverable one-call recipe is not the rated recipe                   | One call on 1536 × 1152, then S17-04's gamma LUT, would match the rated `maxim-gamma` far more closely than the denoise moved it. **Not found** (S17-04 only, see below). | **Difference:** \|one-call − rated\| is 1.68 on average, against 1.27 for \|rated − gamma alone\|. **Grain:** 0.43 for one call, 1.27 rated, 1.48 for gamma alone. **Brightness:** 59.0 vs 58.8. **Looked at the crop** (2× crop at x 1024, y 576, 384 px): the one-call image is visibly softer, with the glints on the fence bars gone and the cornice detail smoothed; the rated image looks close to gamma alone. **Corpus caveat:** one photo, and the one whose noise the phone had already removed (`…/research.md:77`).                                 | STRONG on n = 1 |
| **D3:** full-frame tiling cannot live in the Edge Function                        | A seam that records several predictions per job, or a wall clock that holds 12–35 calls, would kill it. **Not found.**                                                    | One `jobs.replicate_prediction_id`, with the /callback 409 and cross-check (`supabase/functions/enhance/index.ts:415-434`). Free-tier limits of 150 s wall clock and 2 s CPU (`context/archive/2026-11-26-cloud-ai-paths-admin/frame.md:97-107`). One tile cold took 285.7 s (2026-12-13) and one call cold 460 s (2026-12-15).                                                                                                                                                                                                                                 | STRONG          |

## Narrowing Signals

- **Step 4 exit (b).** No question the owner could answer from memory would change the ranking. D1 and D2 are measured on stored images. Gate 2's reasons are already recorded verbatim. D3 rests on documented platform limits. The questioning step was skipped.
- **Prior occurrences point the same way as D1.**
  - S-19: "**Denoising alone does not beat Local here.** NAFNet lost to its own control twice, with and without an exposure curve." (`context/archive/2026-09-28-cloud-model-comparison/evaluations/outcome.md:37`).
  - S-20 step 1: denoise alone lost to a no-denoise control (`context/archive/2026-12-06-replicate-instructir-smoke/research.md:28`).
  - Bread's Auto overexposure was first measured in S-17 (`idea-notes.md`, Success Criteria).
- **Downscaling hides MAXIM's harm as well as its gain.** The independent search reported this, and it was re-measured here.
  - **The harm, at full size.** On gate 1's S17-05 crop (x 19, y 26, 1220 × 1934, full frame), mean luma falls from 16.65 with gamma alone to 13.28 with `maxim-gamma` (−20%), and the share of pixels below 8 rises from 18.4% to 24.3%. That is a darkened, flattened near-black sky, matching the "significant" rating ("niebo wyglada w b zle").
  - **Hidden at Bread's size.** There the same image was rated none.
  - **What this bears on.** The output-size choice: full-frame delivery carries this loss, and Bread-size delivery masks it.

## Cross-System Convention

This class of result has a known shape in this project. Every denoise-only arm so far has been rated about level with the same exposure without the denoise: NAFNet in S-19, NLM and wavelet in S-20, and MAXIM in gate 1. Bread has lost on exposure since S-17. The leading hypothesis for D1 matches that convention.

For D2, lesson `context/foundation/lessons.md:166-171` applies. "Downscale first" is an ablation of the rated artifact, so whether it still reproduces the rated result is the thing to measure. Lesson `:259-263` also applies: the corpus for D2 is one photo, and that photo barely varies noise.

## Discriminator Check

| Proposed experiment                                                                                                                                                                             | Separates                                                                                  | Conflates                                                                                                                                                                      | Cost (money / irreversible / wait)                                                                                                                                                                                                                                                                                                | Already answered by                                                                                                                             |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| **Control arm at Bread's size:** a blind rating of gamma alone (`control-full`, shrunk) against Bread, and/or against `maxim-gamma`. Source: `research.md` Open Questions, "Exposure confound". | D1: whether exposure alone wins over Bread, and how much the denoise adds at Bread's size. | Nothing on the map: the two sides share the same gamma.                                                                                                                        | **Money:** $0, since every image already exists (`test-photos/private/s19/arms/control-full/`, `…/maxim-spike/bread/arms/`). **Irreversible:** nothing. **Wait:** the owner's rating time, unknown, plus building a set.                                                                                                          | Partly answered by the pixel measures above and by gate 1 (full size). Neither is the owner's preference at Bread's size, so neither dominates. |
| **One-call recipe on all eight photos, rated blind against the rated `maxim-gamma`.** Source: `research.md` Architecture Insights 1(b), "a check against the rated output".                     | D2: whether "downscale first, one call" rates as well as the rated recipe.                 | Nothing, when rated against `maxim-gamma` (same gamma). **Rated against Bread instead, it would conflate D1 and D2**: the exposure would decide the pair whichever recipe ran. | **Money:** 7 more calls at $0.006–0.016 each, plus unknown cold-start billing. **Irreversible:** nothing. **Wait:** up to about 8 min per cold call, plus the owner's rating time. **Shape note:** S17-02 (1536 × 888) and S17-21 (1528 × 1016) are not multiples of 64, so the predictor pads them; S17-05 and -06 are portrait. | S17-04 only (this frame's measure), for $0.0218 already spent in spike B. One photo with little noise, so it does not dominate.                 |
| **Replicate parallelism spike.** Source: `research.md` Open Questions, needed only for full-frame tiling.                                                                                       | Part of D3: whether running tiles at once shortens a job.                                  | Nothing on the map. It does not settle where the orchestration runs.                                                                                                           | **Money:** unknown (whether cold boots are billed is unconfirmed). **Irreversible:** nothing. **Wait:** unknown.                                                                                                                                                                                                                  | Nothing found.                                                                                                                                  |
| **JPEG input test.** Source: `research.md` Open Questions.                                                                                                                                      | No dimension on this map.                                                                  | Nothing.                                                                                                                                                                       | **Money:** about $0.006–0.016 a call. **Irreversible:** nothing. **Wait:** minutes.                                                                                                                                                                                                                                               | Nothing found.                                                                                                                                  |

## Reframed (or Confirmed) Problem Statement

> **The actual problem to plan around is**: the path must deliver Local Auto's exposure faithfully, because that is what carried the win over Bread, together with a MAXIM denoise whose rated form, full-frame tiles, does not fit the existing seam. The only form that does fit, downscale first and one call, produced a visibly softer image than the rated one on the one photo tried.

The owner's decision that MAXIM replaces Bread stands, and this brief does not revisit it. It does change what the plan rests on, in three ways.

- **The gamma is load-bearing.** That means exact parity with Local's LUT, its 1.0–1.8 range against the schema's ≤ 1.5 cap, and where the gamma is applied.
- **The rated recipe and the deliverable recipe are different artifacts.** Gate 2's PASS covers the first. Nothing yet covers the second.
- **The cold path is long.** At 460 s it exceeds the 300 s processing watchdog even for a single call.

The initial framing holds on the direction, but not on the assumptions that MAXIM's denoise is what beat Bread and that tiling fits the Edge Function.

## Confidence

**MEDIUM** when written (2026-12-16). **HIGH** after the blind rating on 2026-12-22; see "Verification result (2026-12-22)".

- D1 and D3 are strongly evidenced.
- D2 rests on one photo, and the one with the least noise.
- Whether the softer one-call output rates worse than the rated one is unmeasured, because it is the owner's preference.

Verification steps before /rune-plan:

- Approve the spend for one-call runs on the other seven tuning photos (7 calls, $0.006–0.016 each) — Actor: user
- Run those seven calls, apply each photo's gamma LUT and measure them as for S17-04 — Actor: agent
- Build a blind set of the one-call recipe against the rated `maxim-gamma`, with an optional gamma-alone-vs-Bread arm, from existing images — Actor: agent
- Rate the set blind — Actor: user

## What Changes for /rune-plan

The plan has to choose its recipe knowing three things:

- the one-call recipe is not covered by gate 2;
- gamma parity is load-bearing;
- the cold path exceeds the current watchdog.

If the one-call recipe is chosen, the plan needs a rating of that recipe, or an explicit owner waiver of one, before release. Full-frame tiling needs an orchestrator outside the Edge Function, and it carries the full-size S17-05 sky darkening (−20% luma on the rated crop).

## References

- **Source files:**
  - `supabase/functions/enhance/index.ts:415-434`
  - `src/components/hooks/useCloudJob.ts:101`, `:205-208`
  - `scripts/spikes/maxim-bread-blind.py:136-138`
  - `scripts/spikes/maxim-denoise.py:293-313`
  - `src/lib/services/photo-job.schema.ts:37-38`
- **Related research:** `context/changes/maxim-cloud-path/research.md`, including both 2026-12-15 spikes.
- **Measurements:** run locally with no network, under `systemd-run MemoryMax=3G`. The scripts and log are in the session scratchpad, not committed. The inputs are the gitignored images under `test-photos/private/`.
- **Investigation:**
  - All three dimensions were investigated in this session, because each is narrow.
  - D1 is one measurement over the eight stored gate-2 arms plus the archived gate section.
  - D2 is one measurement plus one crop, on spike B's stored output.
  - D3 is two documented limits and a code location already traced in `research.md`.
- **Pressure test:**
  - Ran the prior-occurrence search (S-19, S-20 and S-17 above) and the inverse check (S17-03 against `bread-fixed`).
  - Ran the independent search with this prompt:
    ```text
    Observation: Jaki przepis MAXIM ma dostarczać ścieżka Cloud AI? Gate 2: PASS 8/8 przeciw obu ramionom Bread (oceniany `maxim-gamma` = kafelki 1024 na pełnym kadrze → gamma z Local Auto → zmniejszenie do 1536; 12 z 15 ocen strony Bread: „za mocno rozjaśnione”). Gate 1: FAIL — przeciw samej gammie z Local (`control-full`) na pełnym rozmiarze MAXIM wygrał 5 z 8, wszystkie lekko; niebo S17-05 „significant”. Spike B: jedno wywołanie mieści 1536×1152 (28 s na ciepło, 460 s na zimno), 9,8 MP nie.
    Surface: /home/piotrmiller/Source/lumina-clean-ai
    What in this system or design space is most likely responsible? Look without preconception.
    Shell: do not pipe a search into head, tail or grep -v; print the command's exit status before you use its output, and capture the output to a file first when you are allowed to write files.
    ```
  - **Result: it independently reached D1.** "Gate 2 … zmierzył głównie ekspozycję, a nie denoise MAXIM". Its own measurements match this brief's: MAE `maxim-gamma` vs `control-full` 1.19–4.00, `bread-auto` vs `control-full` 59.9–156.9.
  - **It also reached D2 on S17-04**, with a different measure. One call changed the image by 2.21 on average against 1.13 for the rated order, and the two recipes differ by 1.56 on average.
  - **It added two points:**
    - the S17-05 darkening, re-measured in this session (see Narrowing Signals);
    - that the live alternatives to MAXIM are Sunburst and Local, not Bread, which is disabled in production. The PRD's "noticeably better than local" is untested for MAXIM.

    The second point is recorded as a signal, not as a reframe: which engine is active is the owner's decision ("bedziemy operowac w admin panelu jaki silnik jest na stronie").

  - **Nothing it found contradicts the leading hypotheses.**

## Verification progress (2026-12-16)

On 2026-12-16 the owner chose "Reproduce / verify first", approved a cap of $0.25 for this change's ledger, and asked for all three blind parts.

- **Step 1, the spend: approved.** The cap is $0.25, covering spike B's $0.0218 and the seven new calls.
- **Step 2, the seven calls: done.** All succeeded, $0.0783 in all. The ledger total is $0.1001 of $0.25 (`test-photos/private/maxim-cloud-path-spike/ledger.jsonl`).
  - **The first call at a new input shape took 69–79 s** of processing: 1536 × 1024, 1536 × 888 and 1152 × 1536.
  - **A repeat of a shape already run took 29–32 s.** This includes 1528 × 1016, which the predictor pads to 1536 × 1024.
  - The S17-01 call also waited 290 s before processing started.
  - Every output has the input's size.
- **D2 measured on all eight photos.** The images are at Bread's size, after each photo's gamma LUT. Grain is the robust σ of luma minus its 3 × 3 box blur.

  | Photo  | \|one-call − rated\| | \|rated − gamma alone\| | Grain: one-call / rated / gamma alone |
  | ------ | -------------------- | ----------------------- | ------------------------------------- |
  | S17-01 | 1.67                 | 3.11                    | 0.46 / 0.72 / 2.20                    |
  | S17-02 | 1.62                 | 1.58                    | 0.56 / 1.01 / 1.81                    |
  | S17-03 | 3.08                 | 4.00                    | 0.62 / 0.83 / 3.49                    |
  | S17-04 | 1.68                 | 1.27                    | 0.43 / 1.27 / 1.48                    |
  | S17-05 | 3.14                 | 2.79                    | 0.68 / 1.73 / 3.34                    |
  | S17-06 | 3.02                 | 1.19                    | 1.15 / 2.02 / 2.30                    |
  | S17-07 | 2.22                 | 3.28                    | 0.60 / 1.26 / 2.47                    |
  | S17-21 | 2.39                 | 2.00                    | 0.50 / 1.17 / 2.49                    |
  - The one-call recipe is smoother than the rated one on all eight photos.
  - It differs from the rated image by more than the denoise moved it on five: S17-02 is about equal, and S17-04, -05, -06 and -21 are larger.
  - It is closer than that on the three noisiest photos: S17-01, -03 and -07.
  - Brightness matches within 1.4.
  - So D2 no longer rests on one photo. Whether the smoother result rates better or worse is what the blind set measures.

- **Step 3, the blind set: built and sealed.**
  - The set is `maxim-recipe-verify-1`, 32 pairs: part 1 one-call vs `maxim-gamma`, part 2 gamma alone vs both Bread arms, part 3 `maxim-gamma` vs gamma alone.
  - Seal and rules: `evaluations/verify-sealed.md`.
  - Built by `scripts/spikes/maxim-recipe-blind.py`.
- **Step 4, the blind rating: done on 2026-12-22.** See the next section.

## Verification result (2026-12-22)

The owner rated `maxim-recipe-verify-1` blind on 2026-12-22 and exported the ratings. `scripts/spikes/maxim-recipe-blind.py score` checked the export against the seal, the manifest and the key. It wrote `evaluations/verify.md`, `evaluations/verify.json` and `evaluations/verify-ratings.json`.

| Part | Comparison                         | Owner's rating                                                                                             | Sealed rule                                                                                 | Verdict                      |
| ---- | ---------------------------------- | ---------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- | ---------------------------- |
| 1    | one-call vs rated `maxim-gamma`    | One-call slightly preferred on 5 (S17-01, -04, -05, -07, -21), tied on 3. No fidelity loss on either side. | Preferred or tied on ≥ 6 of 8, no significant or severe one-call side                       | **HOLDS**                    |
| 2    | gamma alone vs `bread-auto`        | Gamma alone preferred on 8 (7 clear, 1 slight). Bread side: 6 significant, 1 severe, 1 minor.              | Preferred or tied on ≥ 6 of 8 against each Bread arm, no significant or severe control side | **EXPOSURE ALONE PASSES**    |
| 2    | gamma alone vs `bread-fixed`       | Gamma alone preferred on 8 (5 clear, 3 slight). Bread side: 4 significant, 3 minor, 1 none.                | (as above)                                                                                  | (as above)                   |
| 3    | rated `maxim-gamma` vs gamma alone | `maxim-gamma` slightly preferred on 1 (S17-04), tied on 7, gamma alone preferred on 0. No fidelity loss.   | `maxim-gamma` strictly preferred on ≥ 6 of 8                                                | **NO CONSISTENT PREFERENCE** |

All 11 crop reasons are on Bread sides and read "za mocne rozjasnienie" (one is spelled "rzojaśnienie").

**What it settles for the hypotheses.**

- **D1, alternative: confirmed by the owner's rating.** Gamma alone beat both Bread arms on 8 of 8, so gate 2's margin is carried by the exposure.
- **D1, initial framing: NONE.** Its falsifier was found: gamma alone beats Bread. At Bread's size the denoise was preferred on 1 of 8 and tied on 7. This matches the cross-system convention above (S-19, S-20, gate 1).
- **D2: the recipes differ, but the deliverable one does not lose.** The one-call recipe was preferred or tied on all 8 and slightly preferred on 5. The condition in "What Changes for /rune-plan", a rating of the one-call recipe before release, is met for Bread-size output.
- **D3: unchanged.** This set does not bear on it.

**Not checked by this set.**

- **One-call against gamma alone was not rated.** Part 1 puts one-call at or above `maxim-gamma`, and part 3 ties `maxim-gamma` with gamma alone on 7. Preference is not transitive, so whether one-call beats gamma alone is an inference, not a result.
- **Real Local was in no pair.** Gamma alone is Local's exposure without its Gaussian blur.
- **One rater, the owner, on the same eight tuning photos as gates 1 and 2.** The arms were blind; the photos were not new.
- **Full-size output.** The set is at Bread's size only, where gate 1's S17-05 sky loss was rated none.

**What changes for /rune-plan.**

- **The one-call recipe is rated and can be the plan's recipe**: downscale to Bread's size, one MAXIM call, then Local's gamma LUT. It needs no full-frame tiling, so no orchestrator outside the Edge Function.
- **The gamma stays load-bearing**, since it is what beat Bread. Parity with Local's LUT, and its 1.0–1.8 range against the schema's ≤ 1.5 cap, remain plan items.
- **The cold path still exceeds the 300 s processing watchdog**: 460 s for a cold call, and 69–79 s of processing for the first call at each input shape.
- **At Bread's size the denoise itself is not visibly preferred over gamma alone** (1 of 8). The owner's decision that MAXIM replaces Bread stands. Whether a paid MAXIM call is worth it over the free exposure is a product signal for the owner, not a reframe.

**Confidence: HIGH** for D1 and D2 at Bread's size, within the limits listed above.

**Owner decision, 2026-12-22.** Asked whether to stay with MAXIM after part 3 showed the denoise barely visible at Bread's size, the owner answered: "zostaje przy maxim". The product signal above is settled: MAXIM replaces Bread, and the plan proceeds on the one-call recipe.

## Browser parity (plan Phase 1, 2026-12-22)

`scripts/spikes/maxim-client-parity.ts` asked whether the app's browser half of the recipe reproduces what was rated in `maxim-recipe-verify-1`. It ran in headless Chromium 151 (Playwright 1.62.1) on the eight tuning photos, with no network. Result: resampler **FAIL** on all eight, gamma **FAIL** on S17-01 and S17-04, so the plan branch is **stop** (`evaluations/parity.md`).

- **The decode is not the cause.** Chromium's full-size decode of the common JPEGs is bit-identical to S-20's sharp decode on all eight. That decode, put through PIL's Lanczos, reproduces every rated input byte for byte. A scratch diagnostic run after the gate measured this; it is not part of the gate.
- **Canvas scaling is the cause.** The `drawImage` downscale with `imageSmoothingQuality = "high"` differed from the rated Lanczos inputs by a mean |Δ| of 0.80–2.76. Grain ratios were 0.84–1.31: softer on six photos, grainier on S17-07 and S17-21.
- **Auto gamma sits on a knife edge on S17-04.** The highlight guard caps γ at 1.1 when `clipRatio > 0.005`. The rated γ 1.1 came from the owner's Chrome 156, with `clipRatio` 0.00576. Headless Chromium measured 0.0046 and gave γ 1.5703. Scratch diagnostic: the app's own `computeLumaStats` and `recommendParams` on deterministic 512 px downscales of the decoded pixels give γ 1.1 with nearest, cubic, lanczos2 and lanczos3, and γ 1.5703 with linear and mitchell (`clipRatio` 0.0026–0.0086). On S17-01, γ is 1.5386 only with nearest and 1.5596 with every other kernel (ΔLUT 2).
- **What it means.** The rated gamma is a property of the browser that computed it, not of the photo. The same Auto drives Local today, so Local's Auto on photos like S17-04 also varies by browser. That is an existing product property, not something this change introduced. For the MAXIM path, canvas scaling cannot deliver the rated input, and no sampler can promise the rated γ on knife-edge photos.
- **Not checked.** A GPU-accelerated desktop Chrome, Firefox and Safari. Whether the owner's current Chrome still produces the S-19 stats.
