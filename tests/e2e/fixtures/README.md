# E2E fixtures

## `orient-6.jpg`, `orient-2.jpg`

Synthetic images made in this repository for `cloud-upload-orientation.spec.ts`
(change `cloud-exif-orientation`, Phase 2). They are not photographs and derive
from no third-party material, so the test-photograph rule in `AGENTS.md` does
not apply to them.

Each is a 96 × 64 stored RGB JPEG: a mid-grey `rgb(128, 128, 128)` background with
one 24 × 24 red `rgb(230, 20, 20)` block in the stored top-left corner, saved at
quality 95 with 4:4:4 chroma (no subsampling, so the block's colour survives),
with an EXIF IFD0 Orientation tag of 6 or 2.

| File           | Tag | Displayed as                        |
| -------------- | --- | ----------------------------------- |
| `orient-6.jpg` | 6   | 64 × 96, block top-right (90° CW)   |
| `orient-2.jpg` | 2   | 96 × 64, block top-right (mirrored) |

Generated with Pillow 12.3.0 from the repository root:

```bash
python3 -I - <<'EOF'
from PIL import Image
for tag in (6, 2):
    img = Image.new("RGB", (96, 64), (128, 128, 128))
    img.paste((230, 20, 20), (0, 0, 24, 24))
    exif = Image.Exif()
    exif[0x0112] = tag
    img.save(f"tests/e2e/fixtures/orient-{tag}.jpg", "JPEG", quality=95, subsampling=0, exif=exif.tobytes())
EOF
```

Check the tags with `exiftool -s -Orientation -n tests/e2e/fixtures/orient-*.jpg`.

## `exif-gps.jpg`

A synthetic image made in this repository for `sunburst-generative-edit.spec.ts`
(change `gpt-image-26-sunburst-delivery`, Phase 5). It is not a photograph and
derives from no third-party material, so the test-photograph rule in `AGENTS.md`
does not apply to it.

A 320 × 240 RGB JPEG: a dark blue `rgb(24, 28, 52)` background with one 64 × 48
amber `rgb(235, 200, 90)` block, saved at quality 95 with 4:4:4 chroma. Its
EXIF carries `Make`, `Model` and a GPS IFD (52° 13′ 37″ N, 21° 0′ 41″ E), so a
browser upload that forwarded the original bytes would hand OpenAI the photo's
location. The spec asserts the image OpenAI receives has no APP1 segment at all.

Generated with Pillow 12.3.0 from the repository root:

```bash
python3 -I - <<'PY'
from PIL import Image
img = Image.new("RGB", (320, 240), (24, 28, 52))
img.paste((235, 200, 90), (40, 40, 104, 88))
exif = Image.Exif()
exif[0x010F] = "LuminaClean E2E"
exif[0x0110] = "Synthetic GPS fixture"
gps = exif.get_ifd(0x8825)
gps[1] = "N"; gps[2] = (52.0, 13.0, 37.0)
gps[3] = "E"; gps[4] = (21.0, 0.0, 41.0)
img.save("tests/e2e/fixtures/exif-gps.jpg", "JPEG", quality=95, subsampling=0, exif=exif.tobytes())
PY
```

Check it with `exiftool -s -Make -Model -GPSLatitude -GPSLongitude tests/e2e/fixtures/exif-gps.jpg`.

## `maxim-exif-gps-2048.jpg`, `maxim-output-dark.png`

Synthetic images made in this repository for `maxim-denoise-path.spec.ts`
(change `maxim-cloud-path`, Phase 6). They are not photographs and derive from
no third-party material, so the test-photograph rule in `AGENTS.md` does not
apply to them.

- `maxim-exif-gps-2048.jpg` — the upload. A 2048 × 1536 RGB JPEG: a dark blue
  `rgb(24, 28, 52)` background with one 512 × 384 amber `rgb(200, 170, 80)`
  block, saved at quality 95 with 4:4:4 chroma. Its EXIF carries `Make`,
  `Model` and the same GPS IFD as `exif-gps.jpg`. The long edge is over 1536 px,
  so the MAXIM redraw must shrink it to 1536 × 1152, and it is dark enough that
  Auto picks a gamma well above 1.0.
- `maxim-output-dark.png` — the stubbed MAXIM output the fixture server returns.
  A 384 × 288 RGB PNG with no ancillary chunks: a dark `rgb(20, 22, 40)`
  background with one 96 × 72 `rgb(120, 100, 45)` block. The spec asserts the
  rendered result is brighter than these pixels.

Generated with Pillow 12.3.0 from the repository root:

```bash
python3 -I - <<'PY'
from PIL import Image
img = Image.new("RGB", (2048, 1536), (24, 28, 52))
img.paste((200, 170, 80), (256, 256, 768, 640))
exif = Image.Exif()
exif[0x010F] = "LuminaClean E2E"
exif[0x0110] = "Synthetic GPS fixture"
gps = exif.get_ifd(0x8825)
gps[1] = "N"; gps[2] = (52.0, 13.0, 37.0)
gps[3] = "E"; gps[4] = (21.0, 0.0, 41.0)
img.save("tests/e2e/fixtures/maxim-exif-gps-2048.jpg", "JPEG", quality=95, subsampling=0, exif=exif.tobytes())
out = Image.new("RGB", (384, 288), (20, 22, 40))
out.paste((120, 100, 45), (48, 48, 144, 120))
out.save("tests/e2e/fixtures/maxim-output-dark.png", "PNG")
PY
```

Check the upload with `exiftool -s -Make -Model -GPSLatitude -GPSLongitude -ImageSize tests/e2e/fixtures/maxim-exif-gps-2048.jpg`.

## `local-auto-stripes-2048.png`

A synthetic image made in this repository for `local-auto-exact-sample.spec.ts`
(change `local-auto-deterministic-sample`, Phase 4). It is not a photograph and
derives from no third-party material, so the test-photograph rule in `AGENTS.md`
does not apply to it.

A 2048 × 1536 RGB PNG with no ancillary chunks (no ICC profile, `sRGB`, `gAMA`
or `cHRM`), so every browser decodes the same bytes Node reads: grey vertical
stripes repeating every 3 px, one column at 90 and two at 12. Downscaled to
Auto's 512 × 384 analysis size, the stripes alias in a browser's canvas resampler
but average out in the Pillow-exact Lanczos port, so the two samplers disagree
on the median.

Measured in Playwright 1.62.1's Chromium 151.0.7922.34 (headless), Local Auto:

| Sampler                                      | p50 (of 255) | Gamma  |
| -------------------------------------------- | ------------ | ------ |
| Canvas downscale (`sampleImageLuma`)         | 31           | 1.5643 |
| Exact sample (Lanczos port, worker and Node) | 38           | 1.4132 |

The spec re-checks in the running browser that the two gammas stay at least
0.01 apart, and fails with a message pointing here if they do not.

Generated with Pillow 12.3.0 from the repository root:

```bash
python3 -I - <<'PY'
from PIL import Image
w, h = 2048, 1536
row = bytes((90, 12, 12)[x % 3] for x in range(w))
Image.frombytes("L", (w, h), row * h).convert("RGB").save("tests/e2e/fixtures/local-auto-stripes-2048.png", "PNG")
PY
```

Check it has no colour chunk with
`python3 -I -c "from PIL import Image; im = Image.open('tests/e2e/fixtures/local-auto-stripes-2048.png'); print(im.mode, im.size, sorted(im.info))"`,
which prints `RGB (2048, 1536) []`.
