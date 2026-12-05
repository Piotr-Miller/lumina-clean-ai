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

### Verdict options

- **continue**: 10 delivered outputs, no pause trigger, failure hold not reached. Sunburst stays active for the maintainer. Opening a public beta is a separate owner decision, outside this plan.
- **hold**: the failure hold was reached. Sunburst is deactivated until the owner reviews the failures.
- **pause Sunburst**: a pause trigger fired. Sunburst is deactivated, and the triggering output is named with its rating, kind and reason.

### Amendments

None.

## Rollout steps

Order and commands: `context/foundation/production-config.md` §7 "Sunburst path and maintainer bypass — rollout".

| #   | Step                                                                                                     | Date | Result / evidence |
| --- | -------------------------------------------------------------------------------------------------------- | ---- | ----------------- |
| 1   | `npx supabase db push --linked --dry-run` lists only `20261205120000_sunburst_path_and_pilot_bypass.sql` |      |                   |
| 2   | `npx supabase db push --linked`, before the merge                                                        |      |                   |
| 3   | The owner sets `OPENAI_API_KEY` (`npx supabase secrets set`)                                             |      |                   |
| 4   | Merge; the `deploy` job succeeds for the merge commit                                                    |      |                   |
| 5   | `/admin/cloud`: `sunburst` enabled and active; env `0` and DB `paused` kept                              |      |                   |

Cap changes during the pilot: none yet.

## Hosted checks

Procedure: `context/foundation/cloud-live-smoke.md` § "Sunburst (sync path)".

| Check | What it shows                                                                                    | Date | Job / label | Result |
| ----- | ------------------------------------------------------------------------------------------------ | ---- | ----------- | ------ |
| (a)   | A maintainer job completes after a 202; the Edge log shows the `waitUntil` task and usage line   |      |             |        |
| (b)   | The result opens in the app as the owner, with the warning beside Download                       |      |             |        |
| (c)   | A non-admin account gets 503 `cloud_paused`                                                      |      |             |        |
| (d)   | An invalid key gives a failed job (OpenAI 401) that counts in `read_cloud_usage()`; key restored |      |             |        |
| (e)   | The 16:9 maximum-area photo's usage cost is at or below $0.21                                    |      |             |        |

## Attempt ledger

Every admitted Sunburst job, in order of admission. The usage columns come from the Edge log line `enhance.sunburst_call` (`size`, `durationMs`, `usage`, `estUsd`). `Counts toward hold` is `no` only for check (d)'s forced failure and owner cancels.

| #   | Date (UTC) | Job id | Label | Outcome | Error code | Duration | Size | Usage (tokens) | estUsd | Delivered # | Counts toward hold |
| --- | ---------- | ------ | ----- | ------- | ---------- | -------- | ---- | -------------- | ------ | ----------- | ------------------ |

Failures counting toward the hold: 0 of 3.

## Ratings

One row per delivered output, 1–10.

| Delivered # | Label | Categories | Rating | Kinds of change | Covered by warning | Reason / crop reference |
| ----------- | ----- | ---------- | ------ | --------------- | ------------------ | ----------------------- |

## Estimate check

The `estUsd` of the 16:9 maximum-area output (check (e)) set against the seeded estimate of $0.2100, plus the maximum and mean `estUsd` across delivered outputs.

## Verdict

Not reached.
