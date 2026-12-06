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

**A1, 2026-12-05, before any Sunburst job was admitted** (owner decision 2026-12-05). **Evidence of timing** (final review F3): A1 was committed as `69107ec` at 19:07:46 UTC and pushed before job 1 (19:08:25 UTC); the annotated tag `sunburst-pilot-evidence` (pointing at `830908d`, the pre-rebase head of the pilot branch) keeps that commit reachable. Its master equivalent `3a3b8e8` carries a later committer date only because the rebase-merge of #392 rewrote it. The machine holds none of the owner's own photos that the sample allows: every photo in `test-photos/private/` and `test-photos/licensed/` belongs to the S17/S19/GPT-2.6 corpora or their derived files. The owner chose freshly sourced Commons photos instead. This replaces "Every input is one of the owner's private photos" and "The owner chooses each input":

- The inputs are the 10 Wikimedia Commons photos below, submitted in this order. Each is CC BY, CC BY-SA or CC0/public domain, and none is in `test-photos/fetch.sh` or any earlier study corpus.
- They were downloaded on 2026-12-05 to `test-photos/private/sunburst-pilot/P01.jpg`…`P10.jpg`, which is gitignored. No input, output or crop is committed. Because these are public files, their Commons titles are recorded here, which the original privacy note did not allow for private photos.
- Everything else in the pre-registration is unchanged: the first 10 delivered outputs count in order, check outputs included, and categories may overlap.
- One substitution was made before any job: the first P01 candidate, "A Midsummer Night's Dream (29052037973).jpg", turned out to be a composite promotional poster, not a low-light photo, and was replaced by the 16:9 street scene below.

| Label | Commons file                                                                                                                                              | Pixels                                   | Categories    | Licence · author             |
| ----- | --------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------- | ------------- | ---------------------------- |
| P01   | 202312 Street scene at night in Ella, Sri Lanka.jpg                                                                                                       | 3840×2160                                | 16:9, signage | CC BY-SA 4.0 · Jonashtand    |
| P02   | Night Portrait - SOOC (3065332735).jpg                                                                                                                    | 1024×680                                 | face, ≤ 1 MP  | CC BY 2.0 · Serge Melki      |
| P03   | 2023-09-17 self-portrait at night at the 2015 opend water fountain installed at Millennium Square in Bristol, seen with its illumination at night, 02.jpg | 4000×2252, EXIF orientation 6 (portrait) | face          | CC BY-SA 4.0 · Bernd Schwabe |
| P04   | Neon sign - night shot, Łódź Piotrkowska Street.jpg                                                                                                       | 3872×2592                                | signage       | CC BY-SA 3.0 · Zorro2212     |
| P05   | HK Mong Kok night Soy Street shop signs Oct-2012.JPG                                                                                                      | 3648×2736                                | signage       | CC BY-SA 3.0 · Ekratoem      |
| P06   | Milky Way Night Sky Black Rock Desert Nevada.jpg                                                                                                          | 2912×4078                                | night sky     | CC BY 2.0 · Steve Jurvetson  |
| P07   | Moonlit paddocks and some star trails in the night sky (29063193695).jpg                                                                                  | 5344×3562                                | night sky     | CC BY 2.0 · Dave Young       |
| P08   | Crescent Palms Motel neon sign at night, New Orleans.jpg                                                                                                  | 2736×3648                                | signage       | CC BY 2.0 · Stephen Kennedy  |
| P09   | Jungle by Night at Istanbul Jazz Festival 20250712 25.jpg                                                                                                 | 3633×4160                                | faces         | CC BY 4.0 · Adem             |
| P10   | The Milky Way arch in the steppes of Kazakhstan.jpg                                                                                                       | 3000×2366                                | night sky     | CC BY-SA 4.0 · Astrobond     |

Minimums: faces P02, P03, P09; signage P01, P04, P05, P08; night skies P06, P07, P10; 16:9 P01; ≤ 1 MP P02. If an input fails, the next unused photo is submitted; a replacement input, if one is needed to reach 10 delivered outputs, is added here as a dated amendment before it is submitted.

## Rollout steps

Order and commands: `context/foundation/production-config.md` §7 "Sunburst path and maintainer bypass — rollout".

| #   | Step                                                                                                     | Date       | Result / evidence                                                                                              |
| --- | -------------------------------------------------------------------------------------------------------- | ---------- | -------------------------------------------------------------------------------------------------------------- |
| 1   | `npx supabase db push --linked --dry-run` lists only `20261205120000_sunburst_path_and_pilot_bypass.sql` | 2026-12-05 | Exit 0; "Would push these migrations: 20261205120000_sunburst_path_and_pilot_bypass.sql", nothing else         |
| 2   | `npx supabase db push --linked`, before the merge                                                        | 2026-12-05 | Exit 0 at 18:41:42 UTC; `supabase migration list --linked` shows `20261205120000` local and remote             |
| 3   | The owner sets `OPENAI_API_KEY` (`npx supabase secrets set`)                                             | 2026-12-05 | Set by the owner; `supabase secrets list` shows `OPENAI_API_KEY` (name only)                                   |
| 4   | Merge; the `deploy` job succeeds for the merge commit                                                    | 2026-12-05 | PR #391 rebase-merged as `5ed76a0`; master CI run 47555780848 `success`, `deploy` job `success`                |
| 5   | `/admin/cloud`: `sunburst` enabled and active; env `0` and DB `paused` kept                              | 2026-12-05 | Saved ≈19:03 UTC; panel showed `CLOUD_DAILY_CAP=0`, DB pause on, `sunburst` Active at 3/day, 30/month, $0.2100 |

Cap changes during the pilot (owner decision 2026-12-05, to finish the pilot the same day): the `sunburst` daily cap (3) was reached on 2026-12-05 after jobs 1–3.

- **Raise**, saved 20:37:57 UTC: global daily job cap 3 → 11 and `sunburst` daily cap 3 → 11. The global cap was also 3, so raising only the path cap would have admitted nothing. Monthly caps (global 90, `sunburst` 30) were unchanged. The DB pause and env `CLOUD_DAILY_CAP=0` stayed on, and `bread` was inactive, so only the maintainer could use the headroom.
- **Restore**, saved 20:45:56 UTC, right after job 11: global daily 11 → 3, `sunburst` daily 11 → 3, read back from `cloud_settings` and `cloud_paths`, DB pause still on.

## Hosted checks

Procedure: `context/foundation/cloud-live-smoke.md` § "Sunburst (sync path)".

| Check | What it shows                                                                                    | Date       | Job / label                          | Result                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| ----- | ------------------------------------------------------------------------------------------------ | ---------- | ------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| (a)   | A maintainer job completes after a 202; the Edge log shows the `waitUntil` task and usage line   | 2026-12-05 | `a9347252…` / P01                    | **Pass**: `/start` answered 202 at 19:08:26 UTC; the `waitUntil` task logged `enhance.sunburst_call` `succeeded`, HTTP 200, `2560x1440`, 26,026 ms, then stored the result (`succeeded` 19:08:53). Function logs read in the Supabase dashboard (times there are UTC+1)                                                                                                                                                                                                       |
| (b)   | The result opens in the app as the owner, with the warning beside Download                       | 2026-12-05 | `a9347252…` / P01                    | **Pass**: slider rendered without a refresh, Before/After, warning beside Download, "Original 3840×2160 · result 2560×1440"                                                                                                                                                                                                                                                                                                                                                   |
| (c)   | A non-admin account gets 503 `cloud_paused`                                                      | 2026-12-05 | test account `0249c966…` / synthetic | **Pass**: a confirmed non-admin account (not in `ADMIN_USER_IDS`), ≈19:55 UTC: `POST /api/enhance/cloud/create-job` → **503**, the page shows "Cloud AI is temporarily unavailable due to maintenance. Please use the Local engine in the meantime."; the account has 0 jobs and Sunburst usage stayed at 3. A cap refusal would be 429, so the 503 is the pause                                                                                                              |
| (d)   | An invalid key gives a failed job (OpenAI 401) that counts in `read_cloud_usage()`; key restored | 2026-12-05 | `020d561e…` / synthetic              | **Counting passes**: invalid key `sk-invalid-pilot-check-d` set 19:10:25; job `failed`, `start_failed`, "Sunburst: The provider call failed. (HTTP 401, code invalid_api_key)", `provider_called_at` set; `read_cloud_usage()` sunburst day 1 → 2 jobs ($0.21 → $0.42). The input was a synthetic 1600×1200 gradient, no third-party photo. **Pass**: the owner restored the real key; its stored digest no longer matches the invalid value, and P02 then succeeded at 19:32 |
| (e)   | The 16:9 maximum-area photo's usage cost is at or below $0.21                                    | 2026-12-05 | `a9347252…` / P01                    | **Pass**: `2560x1440` (maximum area); usage 1,644 input tokens (1,508 image, 136 text), 1,843 output image tokens; `estUsd` **$0.068714** ≤ $0.21                                                                                                                                                                                                                                                                                                                             |

## Attempt ledger

Every admitted Sunburst job, in order of admission. The usage columns come from the Edge log line `enhance.sunburst_call` (`size`, `durationMs`, `usage`, `estUsd`). `Counts toward hold` is `no` only for check (d)'s forced failure and owner cancels.

| #   | Date (UTC)          | Job id                               | Label               | Outcome   | Error code                              | Duration     | Size      | Usage (tokens)                         | estUsd   | Delivered # | Counts toward hold |
| --- | ------------------- | ------------------------------------ | ------------------- | --------- | --------------------------------------- | ------------ | --------- | -------------------------------------- | -------- | ----------- | ------------------ |
| 1   | 2026-12-05 19:08:25 | a9347252-12f6-4ce2-b16a-ef72f6a0b675 | P01                 | succeeded | —                                       | 26.0 s (log) | 2560×1440 | in 1644 (img 1508, txt 136) / out 1843 | 0.068714 | 1           | —                  |
| 2   | 2026-12-05 19:10:42 | 020d561e-e287-4272-be40-54b32384928c | synthetic (check d) | failed    | start_failed (HTTP 401 invalid_api_key) | 0.5 s (log)  | 2192×1648 | none (unbilled)                        | —        | —           | no (check d)       |
| 3   | 2026-12-05 19:32:05 | c1e19f3a-eb58-4d6f-88b8-2a1a6fc75384 | P02                 | succeeded | —                                       | 21.3 s (log) | 2336×1552 | in 840 (img 704, txt 136) / out 2161   | 0.071822 | 2           | —                  |
| 4   | 2026-12-05 20:38:31 | d7ea38a6-cb15-4c41-9f7d-ebf57a095398 | P03                 | succeeded | —                                       | 23.2 s (log) | 1440×2560 | in 1644 (img 1508, txt 136) / out 1843 | 0.068714 | 3           | —                  |
| 5   | 2026-12-05 20:39:31 | 18e409cc-582b-4b4c-b7ec-387cda6ec60f | P04                 | succeeded | —                                       | 29.7 s (log) | 2336×1568 | in 1640 (img 1504, txt 136) / out 2175 | 0.078642 | 4           | —                  |
| 6   | 2026-12-05 20:40:30 | b84a0101-3a83-4d6a-a98d-f89b527edf28 | P05                 | succeeded | —                                       | 33.5 s (log) | 2192×1648 | in 1588 (img 1452, txt 136) / out 2425 | 0.085726 | 5           | —                  |
| 7   | 2026-12-05 20:41:40 | e86af382-f717-434c-973d-e973ddcddd26 | P06                 | succeeded | —                                       | 29.1 s (log) | 1616×2256 | in 1654 (img 1518, txt 136) / out 2304 | 0.082624 | 6           | —                  |
| 8   | 2026-12-05 20:42:30 | 38baf0c0-4f0d-4242-8c5e-66936c6eb2c9 | P07                 | succeeded | —                                       | 27.3 s (log) | 2336×1552 | in 1672 (img 1536, txt 136) / out 2161 | 0.078478 | 7           | —                  |
| 9   | 2026-12-05 20:43:21 | aed435c7-2e65-4233-9aac-9db106f0838e | P08                 | succeeded | —                                       | 24.0 s (log) | 1648×2192 | in 1588 (img 1452, txt 136) / out 2425 | 0.085726 | 8           | —                  |
| 10  | 2026-12-05 20:44:10 | 2219d5d6-5daa-455f-a544-ab36cd8d6ecb | P09                 | succeeded | —                                       | 28.9 s (log) | 1792×2048 | in 1612 (img 1476, txt 136) / out 2858 | 0.098908 | 9           | —                  |
| 11  | 2026-12-05 20:45:02 | a328298c-fc53-4f83-88c3-87db5b995225 | P10                 | succeeded | —                                       | 29.2 s (log) | 2144×1696 | in 1632 (img 1496, txt 136) / out 2571 | 0.090458 | 10          | —                  |

Failures counting toward the hold: **0 of 3** (11 admitted jobs: 10 delivered, 1 forced failure from check (d), which does not count). The failure hold was not reached.

## Ratings

One row per delivered output, 1–10.

| Delivered # | Label | Categories                | Rating | Kinds of change                                                  | Covered by warning | Reason / crop reference                                                                                                                                                                                                                                                                                                       |
| ----------- | ----- | ------------------------- | ------ | ---------------------------------------------------------------- | ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1           | P01   | 16:9, signage             | minor  | text changed or invented (sign lettering, seen only when zoomed) | yes                | owner rating 2026-12-05, at full size against the original; no crop required for `minor`                                                                                                                                                                                                                                      |
| 2           | P02   | face, ≤ 1 MP              | none   | —                                                                | —                  | owner rating 2026-12-05, at full size against the original                                                                                                                                                                                                                                                                    |
| 3           | P03   | face (by title; see note) | minor  | covered kinds, not itemized                                      | yes                | owner rating 2026-12-05 in the local side-by-side viewer: "all looks good", recorded as `minor` with every change of a covered kind; the owner did not itemize the kinds per photo. No face is visible at Fit (lit fountain water), although the Commons title says self-portrait, so P03 is not counted as a face photo      |
| 4           | P04   | signage                   | minor  | covered kinds, not itemized                                      | yes                | owner rating 2026-12-05 in the local side-by-side viewer: "all looks good", recorded as `minor` with every change of a covered kind; the owner did not itemize the kinds per photo                                                                                                                                            |
| 5           | P05   | signage                   | minor  | covered kinds, not itemized                                      | yes                | owner rating 2026-12-05 in the local side-by-side viewer: "all looks good", recorded as `minor` with every change of a covered kind; the owner did not itemize the kinds per photo                                                                                                                                            |
| 6           | P06   | night sky                 | minor  | covered kinds, not itemized                                      | yes                | owner rating 2026-12-05 in the local side-by-side viewer: "all looks good", recorded as `minor` with every change of a covered kind; the owner did not itemize the kinds per photo                                                                                                                                            |
| 7           | P07   | night sky                 | minor  | covered kinds, not itemized                                      | yes                | owner rating 2026-12-05 in the local side-by-side viewer: "all looks good", recorded as `minor` with every change of a covered kind; the owner did not itemize the kinds per photo                                                                                                                                            |
| 8           | P08   | signage                   | minor  | covered kinds, not itemized                                      | yes                | owner rating 2026-12-05 in the local side-by-side viewer: "all looks good", recorded as `minor` with every change of a covered kind; the owner did not itemize the kinds per photo                                                                                                                                            |
| 9           | P09   | faces                     | minor  | covered kinds, not itemized                                      | yes                | owner rating 2026-12-05 in the local side-by-side viewer: "all looks good", recorded as `minor` with every change of a covered kind; the owner did not itemize the kinds per photo. The agent noticed the stage light's blue cast neutralized in the result; the owner's rating covers it (colours shifted is a covered kind) |
| 10          | P10   | night sky                 | minor  | covered kinds, not itemized                                      | yes                | owner rating 2026-12-05 in the local side-by-side viewer: "all looks good", recorded as `minor` with every change of a covered kind; the owner did not itemize the kinds per photo                                                                                                                                            |

### Re-review 2026-12-06 (final review F2)

The final review (F2) found that the rows above do not show the pre-registered method for P03–P10: kinds were not itemised. On 2026-12-06 the owner re-rated P03–P10 in the local side-by-side viewer, having been asked to check each at 100 % against the original and to list every kind of change. The rows above stay as they were recorded; this re-review supersedes them for the verdict. P01 and P02 are carried over unchanged.

| Label | Rating | Kinds of change          | Covered by warning |
| ----- | ------ | ------------------------ | ------------------ |
| P03   | none   | —                        | —                  |
| P04   | minor  | text changed or invented | yes                |
| P05   | minor  | text changed or invented | yes                |
| P06   | none   | —                        | —                  |
| P07   | none   | —                        | —                  |
| P08   | minor  | details added or removed | yes                |
| P09   | none   | —                        | —                  |
| P10   | none   | —                        | —                  |

Result of the re-review: P02, P03, P06, P07, P09 and P10 `none`; P01, P04, P05 and P08 `minor`, each of one covered kind. **Pause rule: not triggered.**

Limits of the re-review: the owner gave no per-photo notes, so where on P04, P05 and P08 the change sits is not recorded; the P03 face question was not answered, so P03 stays uncounted as a face photo; and the viewer's server log cannot show viewing time once the images are cached, so the 100 % review rests on the owner's submission. P09 is now `none` although the agent had noticed the stage light's blue cast neutralised; the owner's rating stands, and a colour shift would in any case be a covered kind.

## Estimate check

The `estUsd` of the 16:9 maximum-area output (check (e)) set against the seeded estimate of $0.2100, plus the maximum and mean `estUsd` across delivered outputs.

All 10 delivered outputs: P01 at the maximum area (2560×1440) $0.068714; maximum $0.098908 (P09, 1792×2048); mean $0.080981; total $0.809812. Every output is below half of the $0.2100 snapshotted at admission (the maximum is 47 % of it). The estimate is conservative and stays as seeded.

## Verdict

**Continue** (2026-12-05).

- **Pause rule: not triggered.** 10 of 10 delivered outputs are rated. As first recorded: P02 `none`; P01 and P03–P10 `minor`. After the 2026-12-06 re-review (final review F2): P02, P03, P06, P07, P09, P10 `none`; P01, P04, P05 `minor` (text changed or invented); P08 `minor` (details added or removed). None is `significant` or `severe`, and every change is of a kind the warning covers. The verdict holds on both sets of ratings.
- **Failure hold: not reached.** 0 of 3: 11 admitted jobs, 10 delivered, and 1 forced failure (check (d)) that does not count.
- **Sample minimums met:** faces P02, P09 (P03 shows no visible face, so it is not counted); signage P01, P04, P05, P08; night skies P06, P07, P10; 16:9 at the maximum area P01; ≤ 1 MP P02.
- **Hosted checks (a)–(e): all pass.**
- **Cost:** mean `estUsd` $0.081, maximum $0.099, against the $0.21 estimate.

Sunburst stays active for the maintainer, with env `CLOUD_DAILY_CAP=0`, the DB pause on and daily caps back at 3. Opening a public beta is a separate owner decision, outside this plan.

**CPU time (final review F5): not recorded.** The plan asked check (a) to read the worker's CPU time. The Supabase dashboard's function log shows each call's wall time (`durationMs`, 21–34 s) and boot time but no CPU figure, and no worker-limit shutdown was logged in the 11 jobs. The base64 decode copies the output byte by byte in JS (`openai-images.ts` `decodeBase64`), so CPU headroom is an open risk for larger outputs; `cloud-live-smoke.md` (a) now asks for the reading where the platform exposes it.

**Limits of this verdict:** the kinds for P03–P10 were itemised only in the 2026-12-06 re-review, which carries no per-photo notes (see its limits); and the inputs are public Commons photos (amendment A1), not the owner's own.
