---
change_id: replicate-instructir-smoke
title: "One-photo smoke test of InstructIR on Replicate as a possible Bread successor"
status: archived
outcome: abandoned
created: 2026-12-06
updated: 2026-12-08
archived_at: 2026-12-08T21:47:08Z
archive_commit: 85861c3
sync: none
---

## Notes

**Registered 2026-12-06, deliberately NOT started.** Owner decision: "do the test, but not now —
write it as the next possible step". No Replicate call has been made for this change.

### Why

The owner asked whether Replicate now hosts a better candidate than Bread (`mingcv/bread`, switched
off in production since change `sunburst-beta-privacy`). The documentary check is in
[`research.md`](research.md). Its result: **no clearly better replacement on paper**. The one model
that does what Bread does — low-light enhancement **and** denoising in one pass — and that no
earlier change tested is **`mv-lab/instructir`** (MIT; ≈ $0.027 and ≈ 120 s per run on a T4). Its
authors warn that it "struggles to generalize on real-world images".

### What the test is

One prediction of `mv-lab/instructir` on licensed tuning photo S17-04
(`test-photos/licensed/04-phone-whitehouse-iphone13pro.jpg`, CC BY-SA 4.0, recorded in
`test-photos/fetch.sh`) with one instruction asking to brighten the night photo and remove noise.
Record:

1. the output width × height against the input (does it keep ~12 MP, or downscale?);
2. predict time and cold-boot time;
3. the billed amount;
4. the owner's look at the result next to Bread's and real Local's output for the same photo.

**Stop rule:** if the output is much smaller than the input, or the owner judges it clearly worse
than Local, stop and archive as `abandoned`. Only a promising result justifies a wider blind
comparison, which would be a separate step with its own budget.

**Budget:** about $0.03, at most $0.10 with one retry. Needs the owner's Replicate API token at run
time; the token must not be written into the repo.

### What the test does not decide

**Production.** Even a good result cannot reach users through Replicate: Replicate publishes no
data processing agreement and no transfer safeguard (see `research.md` § Production blocker), the
same reason Bread is off and the privacy notice says it stays off. Paths if the result is good:

- **A.** Ask Replicate (support@replicate.com) whether it signs a DPA with standard contractual
  clauses.
- **B.** Self-host the model (MIT licence allows commercial use) at a GPU host whose data terms
  are checked first.

The test itself sends only a licensed repo photo, no user data, so the missing DPA does not block
it.

Model inputs follow the test-photograph rule in `AGENTS.md`; any output image kept as evidence
follows the evidence-image rule (a CC BY-SA derivative stays CC BY-SA, with its README entry).

### Result (2026-12-08): both runs failed, no output

The owner asked to run the test on 2026-12-08 and to retry once, unchanged, after the first
failure. Both predictions used model version `e98baeb9…d3a3` (2024-02-01). The input was the
licensed S17-04 at its public GitHub raw URL (sha256 `c0022a81…`, byte-identical to
`test-photos/licensed/04-phone-whitehouse-iphone13pro.jpg`, 4032 × 3024). The prompt was "Brighten
this night photo and remove the noise."

| Prediction                   | Queue + cold boot | Ran before failing | Result                                                             |
| ---------------------------- | ----------------- | ------------------ | ------------------------------------------------------------------ |
| `h04sm6179srgc0d2ax6r8n4gq4` | 85 s              | 22 s               | `failed`: "Director: unexpected error handling prediction (E1001)" |
| `8rvasa1vydrg80d2axhvp76ham` | 271 s             | 23 s               | the same error                                                     |

- **Output size, predict time:** none; Replicate returned no output and no `metrics`.
- **Cost:** about $0.01 in total (about 45 s of T4 time at $0.000225/s). This is an estimate; the
  billed amount is on the owner's Replicate dashboard.
- **Owner's look:** none possible.
- **Likely cause (not proven):** the same failure after the same run time, twice, points to a
  deterministic limit rather than a transient fault. The most likely one is GPU memory on a T4 at
  12 MP. Replicate's error does not say.

**Reading against the stop rule:** the model did not process a full-size phone photo at all. Making
it work would mean downscaling the input, which the stop rule already treats as a stop ("output much
smaller than the input"). The retry budget is spent. Recommended outcome: archive as `abandoned`.
