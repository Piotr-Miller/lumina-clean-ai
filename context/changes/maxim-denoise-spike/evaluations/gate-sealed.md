# maxim-denoise-spike — blind gate seal

Built by `scripts/spikes/maxim-blind.py build`. The rule is fixed in
`context/changes/maxim-denoise-spike/change.md` (2026-12-13, blind rating). The viewer reads
exactly one machine line:

```text
S20-SEAL kind=gate set_id=maxim-gate-1 set_digest=1fea42215c4956a747f1255162167d8fc66a986531891fe7601d922bdc643f83 key_sha256=e3b4081356ff16516c635e30062f66a56de75b3de709b68d99530d735a35d939
```

## Human control

I open the set `maxim-gate-1` only through `context/archive/2026-11-03-cloud-classical-denoise/references/compare-s20.html`, and I do not open its key or list its folder
before my ratings are exported. This is a procedural commitment, not technical proof that nothing
was opened earlier.
