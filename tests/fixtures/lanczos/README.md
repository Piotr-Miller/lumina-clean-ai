# Lanczos fixtures

Reference bytes for `tests/lanczos.test.ts`, which pins `src/lib/engines/lanczos.ts` byte for byte against
Pillow (change `maxim-cloud-path`, Phase 4, owner decision 2026-12-22).

`cases.json` holds small synthetic RGB images and the bytes Pillow 12.3's
`Image.resize(size, Image.LANCZOS)` makes of them, with no `reducing_gap`. That is the call that made the rated
MAXIM inputs (`scripts/spikes/maxim-bread-blind.py`, `scripts/spikes/maxim-recipe-blind.py`). The cases cover a
4×, a 2.6×, a 3.92× and an odd reduction on both axes, 1.003× on one axis, one axis only, 1-pixel-wide and
1-pixel-tall images, Pillow's tall-image branch (height over 100 × width, resized vertically first) and an
unchanged size.

The images are generated, not photographs: a gradient, hard 0/255 checker cells that make the kernel's
negative lobes clip, and seeded noise.

## Regenerate

```bash
python3 -I tests/fixtures/lanczos/generate.py
```

It refuses to run on any Pillow other than 12.3.x. The output is already in Prettier's JSON style
(`npx prettier --check tests/fixtures/lanczos/cases.json` exits 0).
