"""Generate the Pillow reference fixtures for tests/lanczos.test.ts (change maxim-cloud-path, Phase 4).

    python3 -I tests/fixtures/lanczos/generate.py

Writes tests/fixtures/lanczos/cases.json: small synthetic RGB images and the bytes Pillow's
`Image.resize(size, Image.LANCZOS)` makes of them, with no `reducing_gap` -- the call that made
the rated MAXIM inputs (`scripts/spikes/maxim-bread-blind.py`, `maxim-recipe-blind.py`). Refuses
to run on any Pillow other than 12.3.x, the version `src/lib/engines/lanczos.ts` ports. The
images are synthetic (a gradient, hard 0/255 edges that make the kernel's negative lobes clip,
and seeded noise), so no photograph is involved.
"""

import base64
import hashlib
import json
import sys
from pathlib import Path

import PIL
from PIL import Image

OUT = Path(__file__).resolve().parent / "cases.json"

# (name, (in_w, in_h), (out_w, out_h))
CASES = [
    ("reduce-4x", (64, 48), (16, 12)),
    ("reduce-2.6x", (52, 39), (20, 15)),
    ("reduce-3.92x", (98, 65), (25, 17)),
    ("reduce-odd", (97, 61), (37, 23)),
    ("reduce-1.003x-horizontal", (1003, 6), (1000, 6)),
    ("reduce-1.003x-vertical", (6, 1003), (6, 1000)),
    ("one-axis-horizontal", (60, 20), (15, 20)),
    ("one-axis-vertical", (20, 60), (20, 15)),
    ("one-pixel-wide", (1, 40), (1, 10)),
    ("one-pixel-tall", (40, 1), (10, 1)),
    ("tall-branch", (3, 400), (2, 100)),
    ("same-size", (10, 7), (10, 7)),
]


def synthetic(w: int, h: int, seed: int) -> bytes:
    """A deterministic RGB image: gradient + hard 0/255 checker cells + noise."""
    state = seed & 0x7FFFFFFF
    out = bytearray(w * h * 3)
    i = 0
    for y in range(h):
        for x in range(w):
            for c in range(3):
                state = (state * 1103515245 + 12345) & 0x7FFFFFFF
                v = (x * 255 // max(1, w - 1) + y * 255 // max(1, h - 1) + c * 85) % 256
                if ((x // 3) + (y // 3)) % 5 == 0:
                    v = 255 if (x + y + c) % 2 else 0
                v += (state >> 16) % 61 - 30
                out[i] = min(255, max(0, v))
                i += 1
    return bytes(out)


def main() -> int:
    if not PIL.__version__.startswith("12.3."):
        print(f"refused: Pillow {PIL.__version__}; these fixtures pin Pillow 12.3.x", file=sys.stderr)
        return 2
    cases = []
    for n, (name, (w, h), (ow, oh)) in enumerate(CASES):
        raw = synthetic(w, h, 0x5EED + n)
        img = Image.frombytes("RGB", (w, h), raw)
        res = img.resize((ow, oh), Image.LANCZOS)
        out = res.tobytes()
        assert len(out) == ow * oh * 3
        cases.append(
            {
                "name": name,
                "width": w,
                "height": h,
                "outWidth": ow,
                "outHeight": oh,
                "input": base64.b64encode(raw).decode("ascii"),
                "output": base64.b64encode(out).decode("ascii"),
                "outputSha256": hashlib.sha256(out).hexdigest(),
            }
        )
    doc = {
        "generator": "tests/fixtures/lanczos/generate.py",
        "pillow": PIL.__version__,
        "call": "Image.frombytes('RGB', size, input).resize((outWidth, outHeight), Image.LANCZOS).tobytes()",
        "pixelFormat": "RGB, 3 bytes per pixel, row-major, base64",
        "cases": cases,
    }
    OUT.write_text(json.dumps(doc, indent=2) + "\n", encoding="utf-8")
    print(f"wrote {OUT} ({len(cases)} cases, Pillow {PIL.__version__})")
    return 0


if __name__ == "__main__":
    sys.exit(main())
