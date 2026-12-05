# Sunburst rollout and maintainer pilot

The dated record of Phase 7 of [`plan.md`](../plan.md): the production rollout of the `sunburst` path, the hosted sync-path checks, and the maintainer-only pilot of 10 delivered outputs.

**This repository is public.** The pilot photos are the owner's private photos. No source photo, output, crop or screenshot is committed here, and no file name is recorded. Each photo is named only by an opaque label (`P01`, `P02`, …) assigned in submission order. Rating evidence (crops) stays in the owner's private storage, and this record cites it by label.

## Pre-registration

Written and committed on the implementation branch on 2026-12-05, before the merge. `sunburst` can be activated only after that merge deploys (rollout step 5 follows step 4), so master history shows this section predates every pilot job. Nothing in this section changes once the first Sunburst job is admitted. A correction after that point is appended under "Amendments" with its date and reason, and the original text stays.

### Sample

- The pilot's outputs are the **first 10 delivered** (`succeeded`) Sunburst outputs after activation, counted in order of admission. Outputs from hosted checks (a), (b) and (e) count. No delivered output is discarded, replaced or re-run to improve the sample (owner decision 2026-12-05).
- Every input is one of the owner's private photos. None comes from the S17 set or from any earlier study corpus.
- The 10 outputs must include at least:
  - 2 with faces;
  - 2 with signage (readable lettering);
  - 2 night skies;
  - 1 photo with a 16:9 aspect ratio. Every 16:9 input is sent at the maximum request area, 2560×1440 = 3,686,400 px, under the size rule;
  - 1 photo of 1 MP (1,000,000 px) or less.
- A photo counts toward every category it meets (owner decision 2026-12-05). The minimums are met when each count is reached.
- The owner chooses each input so that the minimums can still be met. Outputs still count in the order they were delivered.

### Review method

- The owner reviews each output **at full size, against the original**, in the app's comparison or an equivalent side-by-side view at 100 %. Faces, lettering and night skies get special attention.
- Each output is rated on the study's fidelity scale (S-20, as used in `gpt-image-26-screen` and `gpt-image-26-wider`): `none < minor < significant < severe`.
  - A `significant` or `severe` rating needs at least one crop and a reason that says what is visible without zoom.
  - `uncertain` is not a final rating. The output is re-rated before the verdict.
- Each output also records the **kinds** of change seen, against the warning the app shows: "Cloud AI may redraw faces, change or invent text, add or remove details, and shift colours." Covered kinds are: faces redrawn; text changed or invented; details added or removed; colours shifted. Any other kind of change is recorded as **not covered**, with a description.

### Pause rule

Sunburst is **paused** (deactivated in `/admin/cloud`) as soon as either of these happens, without waiting for the 10th output:

1. one output is rated `significant` or `severe`; or
2. one output shows a change of a kind the warning does not cover.

A `minor` change of a covered kind, a face redrawn as a different person included, does not pause it. The face risk rests on the warning, not on this rule.

### Failure hold

- Every admitted Sunburst job goes in the attempt ledger below, whatever its outcome.
- Sunburst is **held for review** (deactivated until the owner decides) if **3 or more** admitted Sunburst jobs fail, with any error code, before the 10th delivered output.
- These failures are listed in the ledger but **do not count** toward the hold:
  - check (d)'s deliberately forced failure (invalid key, OpenAI 401);
  - jobs the owner cancels.
- A failed job never counts toward the 10 delivered outputs.

### Caps during the pilot

The pilot runs at the seeded `sunburst` caps: 3 jobs/day and 30/month, estimate $0.21 per job. That means at least four UTC days for 10 delivered outputs plus check (d). If the owner raises a cap in `/admin/cloud` for the pilot, the raise and its restore are recorded under "Rollout steps", each with its date and its old and new value.

### Verdict

**Continue** (2026-12-05).

- **Pause rule: not triggered.** 10 of 10 delivered outputs are rated: P02 `none`; P01 and P03–P10 `minor`. None is `significant` or `severe`, and the owner judged every change to be of a kind the warning covers.
- **Failure hold: not reached.** 0 of 3: 11 admitted jobs, 10 delivered, and 1 forced failure (check (d)) that does not count.
- **Sample minimums met:** faces P02, P09 (P03 shows no visible face, so it is not counted); signage P01, P04, P05, P08; night skies P06, P07, P10; 16:9 at the maximum area P01; ≤ 1 MP P02.
- **Hosted checks (a)–(e): all pass.**
- **Cost:** mean `estUsd` $0.081, maximum $0.099, against the $0.21 estimate.

Sunburst stays active for the maintainer, with env `CLOUD_DAILY_CAP=0`, the DB pause on and daily caps back at 3. Opening a public beta is a separate owner decision, outside this plan.

**Limits of this verdict:** the owner did not record the kind of each `minor` change for P03–P10, only that every one is covered by the warning; and the inputs are public Commons photos (amendment A1), not the owner's own.
