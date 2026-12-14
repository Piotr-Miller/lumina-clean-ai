# maxim-denoise-spike — second blind gate seal (MAXIM against Bread)

Built by `scripts/spikes/maxim-bread-blind.py build`. The rule is fixed in
`context/changes/maxim-denoise-spike/change.md` (2026-12-14, second blind gate). The viewer reads
exactly one machine line:

```text
S20-SEAL kind=gate set_id=maxim-bread-gate-1 set_digest=66790a4e19c49edb27ba13fa202b466c5f312a91f6967aabcfbf262fa5e26807 key_sha256=14c1f134526892180b03ea066f290b8fd418f1600c6ba3ab227fa534868b719f
```

## Human control

I open the set `maxim-bread-gate-1` only through `context/archive/2026-11-03-cloud-classical-denoise/references/compare-s20.html`, and I do not open its key or list its folder
before my ratings are exported. This is a procedural commitment, not technical proof that nothing
was opened earlier.
