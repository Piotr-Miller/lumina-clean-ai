# maxim-cloud-path — blind verification seal (one-call recipe, exposure confound)

Built by `scripts/spikes/maxim-recipe-blind.py build` before any rating. The rules below are fixed
here, with the set, and `score` applies them unchanged.

- **Part 1, one-call recipe vs the rated recipe (8 pairs).** `one-call` (shrink to Bread's size,
  one MAXIM call, Local gamma) against `maxim-gamma` (gate 2's rated image). HOLDS if `one-call` is
  preferred or tied on at least 6 of 8 photos and no `one-call` side is rated significant or
  severe; otherwise DOES NOT HOLD.
- **Part 2, exposure alone vs Bread (16 pairs).** `control-full` (Local gamma, no denoise) against
  `bread-auto` and `bread-fixed`. EXPOSURE ALONE PASSES gate 2's rule if `control-full` is preferred
  or tied on at least 6 of 8 photos against each Bread arm and no `control-full` side is significant
  or severe.
- **Part 3, denoise at Bread's size (8 pairs).** `maxim-gamma` against `control-full`. DENOISE
  PREFERRED AT BREAD SIZE if `maxim-gamma` is preferred (not tied) on at least 6 of 8 photos with no
  significant or severe `maxim-gamma` side; otherwise NO CONSISTENT PREFERENCE.

BLOCKED, as in gate 2: a missing answer, an `uncertain` level, or a significant or severe level
without a crop and a reason. The viewer reads exactly one machine line:

```text
S20-SEAL kind=gate set_id=maxim-recipe-verify-1 set_digest=f1b037df74427830144f385983e8f95c1593b379afbb9aab23b795fb11fcd976 key_sha256=fda62fb3ae55b0507123ad933580f65adae13e41628cc748d5382f759d8ea685
```

## Human control

I open the set `maxim-recipe-verify-1` only through `context/archive/2026-11-03-cloud-classical-denoise/references/compare-s20.html`, and I do not open its key or list its folder
before my ratings are exported. This is a procedural commitment, not technical proof that nothing
was opened earlier.
