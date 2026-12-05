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
