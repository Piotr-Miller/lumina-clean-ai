#!/usr/bin/env python3
"""Blind rating of MAXIM against Bread (change `maxim-denoise-spike`, second gate), on S-20's viewer.

  python3 scripts/spikes/maxim-bread-blind.py prepare
  python3 scripts/spikes/maxim-bread-blind.py build --set <set_id>
  python3 scripts/spikes/maxim-bread-blind.py gate  --set <set_id> --export <ratings.json>

prepare: for each of the eight tuning photos, finds the Bread runs (pinned version) at the app's
Cloud Auto values (S-17 offline harness) and at gamma 1.0 / strength 0.05, on the input the app
uploads: the licensed JPEG, or for an EXIF-oriented photo its upright sRGB redraw at quality 0.92.
Several runs of one setting must agree byte for byte. It then writes, under
test-photos/private/maxim-spike/bread/arms/:
  bread-auto/<id>.png   the Auto run after the app's chroma post-pass (scripts/spikes/chroma-postpass.ts)
  maxim-gamma/<id>.png  MAXIM's full-frame arm (verified as in maxim-blind.py), Lanczos to Bread's size
  original/<id>.png     S-20's decoded PNG, Lanczos to the same size
and prep.json with every hash. `bread-fixed` is the 1.0 / 0.05 run itself.

build: 16 pairs, the eight photos x {maxim-gamma vs bread-auto, maxim-gamma vs bread-fixed}, in the
same form as maxim-blind.py (secrets, stored-deflate PNGs, one mtime, manifest.js, the key). Seal:
context/changes/maxim-denoise-spike/evaluations/gate2-sealed.md (write-once).

gate: the rule fixed in change.md (2026-12-14, second blind gate). BLOCKED as in the first gate.
FAIL if, against either Bread arm, MAXIM is preferred or tied on fewer than 6 of 8 photos, or if
MAXIM's worst fidelity on a photo across its two pairs is significant or severe. PASS otherwise.
Writes evaluations/gate2.json, gate2.md and gate2-ratings.json (write-once).

No network and no paid calls; the Bread calls were made with scripts/spikes/bread-spike.ts.
Exit: 0 prepared, built or PASS; 1 FAIL; 2 usage; 3 BLOCKED.
"""

from __future__ import annotations

import argparse
import datetime as dt
import importlib.util
import io
import json
import os
import shutil
import secrets
import subprocess
import sys
import tempfile
from pathlib import Path

import numpy as np
from PIL import Image, ImageCms, ImageOps

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
_spec = importlib.util.spec_from_file_location("maxim_blind", HERE / "maxim-blind.py")
mb = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(mb)
md = mb.md
need, Blocked, sha_file, sha_bytes, rel, decode = mb.need, mb.Blocked, mb.sha_file, mb.sha_bytes, mb.rel, mb.decode

MANIFEST = ROOT / "test-photos" / "s17-benchmark.json"
HARNESS = md.PRIV / "s17" / "harness"
BREAD = md.OUT / "bread"
ARMS = BREAD / "arms"
PREP = BREAD / "prep.json"
RUN_DIRS = (md.PRIV / "s17" / "direct", BREAD / "runs")
BREAD_VERSION = "057a4e073829a8c50f2622206f71a8ed25331cd07a520bc264469389c7c11e54"
FIXED = (1.0, 0.05)
REDRAW_QUALITY = 92  # the app's JPEG_QUALITY 0.92 (src/lib/engines/canvas-helpers.ts)
ARM = "maxim-gamma"
REFS = ("bread-auto", "bread-fixed")
SEAL = mb.EVAL / "gate2-sealed.md"
OUT_JSON, OUT_MD, OUT_RATINGS = (mb.EVAL / n for n in ("gate2.json", "gate2.md", "gate2-ratings.json"))
NOT_WORSE = ("maxim-clear", "maxim-slight", "tie")
PHOTOS_REQUIRED, NOT_WORSE_REQUIRED = 8, 6


def entries() -> dict:
    return {e["id"]: e for e in json.loads(MANIFEST.read_text())["entries"]}


def upright_redraw(src: Path) -> bytes:
    """An EXIF-oriented photo as the app uploads it to Bread: upright, sRGB, JPEG 0.92, no metadata."""
    with Image.open(src) as im:
        icc = im.info.get("icc_profile")
        up = ImageOps.exif_transpose(im).convert("RGB")
    if icc:
        up = ImageCms.profileToProfile(up, ImageCms.ImageCmsProfile(io.BytesIO(icc)), ImageCms.createProfile("sRGB"),
                                       renderingIntent=ImageCms.Intent.RELATIVE_COLORIMETRIC, outputMode="RGB")
    buf = io.BytesIO()
    up.save(buf, "JPEG", quality=REDRAW_QUALITY)
    return buf.getvalue()


def bread_input(e: dict) -> tuple[Path, str]:
    src = ROOT / e["path"]
    need(sha_file(src) == e["sha256"], f"{e['id']}: {e['path']} does not match the s17 manifest")
    if e.get("exif_orientation") in (None, 1):
        return src, e["sha256"]
    path = BREAD / "inputs" / f"{e['id']}-upright-q92.jpg"
    need(path.read_bytes() == upright_redraw(src), f"{e['id']}: {rel(path)} is not the upright redraw")
    return path, sha_file(path)


def auto_values(e: dict) -> tuple[float, float]:
    a = json.loads((HARNESS / f"{e['id']}.auto.json").read_text())
    need(a.get("input_sha256") == e["sha256"], f"{e['id']}: the Auto values were computed on other bytes")
    return float(a["cloud"]["gamma"]), float(a["cloud"]["strength"])


def find_run(pid: str, gamma: float, strength: float, input_sha: str) -> dict:
    hits = []
    for d in RUN_DIRS:
        for sc in sorted(d.rglob("*.png.json")):
            r = json.loads(sc.read_text())
            if (r.get("version") == BREAD_VERSION and float(r["gamma"]) == gamma and float(r["strength"]) == strength
                    and r.get("input_sha256") == input_sha):
                out = sc.with_suffix("")
                need(sha_file(out) == r["output_sha256"], f"{rel(out)} differs from its run record")
                hits.append({"path": rel(out), "prediction_id": r["prediction_id"], "gamma": gamma,
                             "strength": strength, "input_sha256": input_sha, "output_sha256": r["output_sha256"]})
    need(hits, f"{pid}: no Bread run at gamma {gamma} / strength {strength} on input {input_sha[:12]}")
    need(len({h["output_sha256"] for h in hits}) == 1, f"{pid}: Bread runs at {gamma} / {strength} disagree")
    return {**hits[0], "runs": [h["prediction_id"] for h in hits]}


def chroma(src: Path, out: Path) -> None:
    pixels, _ = decode(src)
    h, w = pixels.shape[:2]
    rgba = np.dstack([pixels, np.full((h, w), 255, np.uint8)])
    with tempfile.TemporaryDirectory() as t:
        a, b = Path(t) / "in.rgba", Path(t) / "out.rgba"
        a.write_bytes(rgba.tobytes())
        subprocess.run(["npx", "tsx", str(HERE / "chroma-postpass.ts"), str(a), str(b), str(w), str(h)],
                       check=True, cwd=ROOT, stdout=subprocess.DEVNULL)
        back = np.frombuffer(b.read_bytes(), np.uint8).reshape(h, w, 4)
    Image.fromarray(np.ascontiguousarray(back[:, :, :3])).save(out, "PNG")


def shrink(src: Path, size: tuple[int, int], out: Path) -> None:
    pixels, _ = decode(src)
    Image.fromarray(pixels).resize(size, Image.LANCZOS).save(out, "PNG")


def prepare() -> int:
    es = entries()
    for sub in ("bread-auto", ARM, "original"):
        (ARMS / sub).mkdir(parents=True, exist_ok=True)
    photos = {}
    for pid in md.TUNING:
        e = es[pid]
        src = mb.sources(pid)  # verifies decoded, MAXIM's output and the maxim-gamma arm
        inp, inp_sha = bread_input(e)
        ga, sa = auto_values(e)
        auto, fixed = find_run(pid, ga, sa, inp_sha), find_run(pid, *FIXED, inp_sha)
        with Image.open(ROOT / auto["path"]) as a, Image.open(ROOT / fixed["path"]) as f:
            size = a.size
            need(f.size == size, f"{pid}: Bread outputs differ in size, {a.size} vs {f.size}")
        with Image.open(src["original"]) as o:
            full = o.size
        stretch = (size[0] / full[0]) / (size[1] / full[1]) - 1
        need(abs(stretch) < 0.01, f"{pid}: Bread's {size} is not the original's {full} shape (sideways?)")
        paths = {"bread-auto": ARMS / "bread-auto" / f"{pid}.png", ARM: ARMS / ARM / f"{pid}.png",
                 "original": ARMS / "original" / f"{pid}.png"}
        chroma(ROOT / auto["path"], paths["bread-auto"])
        shrink(src[ARM], size, paths[ARM])
        shrink(src["original"], size, paths["original"])
        photos[pid] = {"input": rel(inp), "input_sha256": inp_sha, "auto": auto, "fixed": fixed,
                       "size": list(size), "full_size": list(full), "aspect_stretch": round(stretch, 5),
                       "arms": {k: {"path": rel(p), "sha256": sha_file(p)} for k, p in paths.items()}
                       | {"bread-fixed": {"path": fixed["path"], "sha256": fixed["output_sha256"]}}}
        print(f"{pid}: Auto {ga:.4g} / {sa:.4g} ({auto['prediction_id'][:8]}), fixed ({fixed['prediction_id'][:8]}), "
              f"{size[0]}x{size[1]} from {full[0]}x{full[1]}", flush=True)
    PREP.write_text(json.dumps({"bread_version": BREAD_VERSION, "fixed": FIXED, "photos": photos}, indent=1) + "\n")
    print(f"wrote {rel(PREP)}")
    return 0


def seal_text(set_id: str, digest: str, key_sha: str) -> str:
    return f"""# maxim-denoise-spike — second blind gate seal (MAXIM against Bread)

Built by `scripts/spikes/maxim-bread-blind.py build`. The rule is fixed in
`context/changes/maxim-denoise-spike/change.md` (2026-12-14, second blind gate). The viewer reads
exactly one machine line:

```text
S20-SEAL kind=gate set_id={set_id} set_digest={digest} key_sha256={key_sha}
```

## Human control

I open the set `{set_id}` only through `{mb.VIEWER}`, and I do not open its key or list its folder
before my ratings are exported. This is a procedural commitment, not technical proof that nothing
was opened earlier.
"""


def build(set_id: str) -> int:
    final = mb.SETS / set_id
    need(not os.path.lexists(final), f"{rel(final)} exists: a set_id is never reused")
    need(not SEAL.exists(), f"{rel(SEAL)} exists: this gate is built once")
    prep = json.loads(PREP.read_text())
    srcs = {}
    for pid in md.TUNING:
        arms = prep["photos"][pid]["arms"]
        for k, a in arms.items():
            need(sha_file(ROOT / a["path"]) == a["sha256"], f"{pid}: {a['path']} changed since prepare")
        srcs[pid] = {k: ROOT / a["path"] for k, a in arms.items()}
    r = secrets.SystemRandom()
    pairs = [(pid, ref) for pid in md.TUNING for ref in REFS]
    r.shuffle(pairs)
    tmp = Path(tempfile.mkdtemp(prefix=f".{set_id}-", dir=mb.SETS))
    try:
        items, key_items = [], {}
        for n, (pid, ref) in enumerate(pairs, 1):
            item = f"p{n:02d}"
            mside = r.choice(("A", "B"))
            rside = "B" if mside == "A" else "A"
            ks = {"original": mb.write_copy(srcs[pid]["original"], tmp / f"{item}-original.png")}
            for side in ("A", "B"):
                ks[side] = mb.write_copy(srcs[pid][ARM if side == mside else ref], tmp / f"{item}-{side}.png")
            items.append({"id": item, "photo": pid,
                          "original": {"src": f"{item}-original.png", "dimensions": ks["original"]["dimensions"]},
                          "images": {"A": {"src": f"{item}-A.png"}, "B": {"src": f"{item}-B.png"}}})
            key_items[item] = {"photo": pid, "comparison": ref,
                               "sides": {mside: {"arm": ARM}, rside: {"arm": ref}}, "sources": ks}
            print(f"{item}: written", flush=True)
        payload = {"set_id": set_id, "kind": "gate", "items": items}
        digest = mb.canonical_digest(payload)
        payload["set_digest"] = digest
        (tmp / "manifest.js").write_text(
            "window.S20_SET = " + json.dumps(payload, sort_keys=True, indent=1, ensure_ascii=False) + ";\n")
        key = {"set_id": set_id, "kind": "gate", "set_digest": digest,
               "built_at": dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
               "treatment": {"arm": ARM, "model": "google-research/maxim", "version": md.VERSION,
                             "mode": "Image Denoising", "tile": md.TILE, "min_overlap": md.MIN_OVERLAP,
                             "shown_at": "Bread's output size, Lanczos"},
               "references": {"bread-auto": "Bread at the app's Cloud Auto values, then denoiseChroma",
                              "bread-fixed": "Bread at gamma 1.0, strength 0.05", "bread_version": BREAD_VERSION},
               "prep_sha256": sha_file(PREP), "items": key_items}
        (tmp / mb.KEY_NAME).write_text(json.dumps(key, sort_keys=True, indent=1) + "\n")
        key_sha = sha_file(tmp / mb.KEY_NAME)
        for p in tmp.iterdir():
            os.utime(p, ns=(mb.FILE_TIME_NS, mb.FILE_TIME_NS))
        need(not os.path.lexists(final), f"{rel(final)} appeared during the build")
        os.rename(tmp, final)
    except BaseException:
        shutil.rmtree(tmp, ignore_errors=True)
        raise
    text = seal_text(set_id, digest, key_sha)
    SEAL.write_text(text)
    line = mb.SEAL_LINE.search(text).group(0)
    try:
        subprocess.run(["wl-copy"], input=line.encode(), check=True, timeout=10)
        copied = " (copied to the clipboard)"
    except (OSError, subprocess.SubprocessError):
        copied = ""
    print(f"\nbuilt {len(items)} pairs in {rel(final)}\nseal: {rel(SEAL)}{copied}\n{line}\n"
          f"viewer: {mb.VIEWER}?set={set_id}")
    return 0


def gate(set_id: str, export: Path) -> int:
    need(not OUT_JSON.exists(), f"{rel(OUT_JSON)} exists: the gate is decided once")
    m = mb.SEAL_LINE.search(SEAL.read_text()) if SEAL.exists() else None
    need(m is not None and m.group(1) == set_id, f"no seal for {set_id} in {rel(SEAL)}")
    digest, key_sha = m.group(2), m.group(3)
    M = mb.load_manifest(set_id)
    need(M.get("set_digest") == digest and mb.canonical_digest(M) == digest, "the manifest does not match its seal")
    need(sha_file(mb.SETS / set_id / mb.KEY_NAME) == key_sha, "the key does not match its seal")
    ex = json.loads(export.read_text())
    need(ex.get("viewer") == "compare-s20" and ex.get("kind") == "gate" and ex.get("set_id") == set_id
         and ex.get("set_digest") == digest, "the export is not this set's")
    dims = {it["id"]: it["original"]["dimensions"] for it in M["items"]}
    ratings = {r["pair_id"]: r for r in ex.get("ratings", [])}
    need(len(ratings) == len(ex["ratings"]) == len(dims) and set(ratings) == set(dims),
         "the export does not rate exactly this set's pairs")
    problems = []
    for item in sorted(ratings):
        r = ratings[item]
        if r.get("quality") not in mb.QUALITY:
            problems.append(f"{item}: no quality answer")
        for s in ("A", "B"):
            f = (r.get("fidelity") or {}).get(s) or {}
            lvl = f.get("level")
            if lvl not in mb.LEVELS:
                problems.append(f"{item} {s}: no fidelity level")
            elif lvl == "uncertain":
                problems.append(f"{item} {s}: uncertain")
            elif lvl in mb.NEEDS_EVIDENCE and not (f.get("crops") and str(f.get("reason", "")).strip()):
                problems.append(f"{item} {s}: {lvl} without a crop and a reason")
            if not all(mb.valid_crop(c, dims[item]) for c in f.get("crops", [])):
                problems.append(f"{item} {s}: a crop outside the image")
    if problems:
        print("BLOCKED:\n  " + "\n  ".join(problems))
        return 3

    key = json.loads((mb.SETS / set_id / mb.KEY_NAME).read_text())
    rows: dict = {}
    for item, k in key["items"].items():
        mside = next(s for s, v in k["sides"].items() if v["arm"] == ARM)
        rside = "B" if mside == "A" else "A"
        q = ratings[item]["quality"]
        if q == "tie":
            pref = "tie"
        else:
            side, strength = q.split("-")
            pref = ("maxim-" if side == mside else "bread-") + strength
        rows.setdefault(k["photo"], {})[k["comparison"]] = {
            "pair": item, "maxim_side": mside, "quality": pref,
            "maxim_fidelity": ratings[item]["fidelity"][mside], "bread_fidelity": ratings[item]["fidelity"][rside]}
    need(sorted(rows) == sorted(md.TUNING) and all(sorted(v) == sorted(REFS) for v in rows.values()),
         "the key does not cover every photo against both Bread arms")

    not_worse = {ref: 0 for ref in REFS}
    fidelity_fail, photos = [], {}
    for pid in md.TUNING:
        for ref in REFS:
            not_worse[ref] += rows[pid][ref]["quality"] in NOT_WORSE
        worst = max((rows[pid][ref]["maxim_fidelity"]["level"] for ref in REFS), key=mb.SEVERITY.get)
        if mb.SEVERITY[worst] >= mb.SEVERITY["significant"]:
            fidelity_fail.append(pid)
        photos[pid] = {**{f"vs_{ref}": rows[pid][ref] for ref in REFS}, "worst_maxim_fidelity": worst}
    reasons = [f"{not_worse[ref]} of {PHOTOS_REQUIRED} photos with MAXIM preferred or tied against {ref}, "
               f"{NOT_WORSE_REQUIRED} required" for ref in REFS if not_worse[ref] < NOT_WORSE_REQUIRED]
    if fidelity_fail:
        reasons.append(f"significant or severe MAXIM fidelity loss on {', '.join(fidelity_fail)}")
    verdict = "FAIL" if reasons else "PASS"
    report = {"verdict": verdict, "not_worse": not_worse, "not_worse_required": NOT_WORSE_REQUIRED,
              "photos_required": PHOTOS_REQUIRED, "reasons": reasons, "set_id": set_id, "set_digest": digest,
              "key_sha256": key_sha, "rated_on": ex.get("rated_on"), "treatment": key["treatment"],
              "references": key["references"], "photos": photos}

    shutil.copyfile(export, OUT_RATINGS)
    OUT_JSON.write_text(json.dumps(report, indent=1, ensure_ascii=False) + "\n")
    counts = ", ".join(f"`{ref}` {not_worse[ref]} of {PHOTOS_REQUIRED}" for ref in REFS)
    lines = [
        "# maxim-denoise-spike — second blind gate verdict (MAXIM against Bread)", "",
        f"**Verdict: {verdict}.** Photos with MAXIM preferred or tied: {counts} ({NOT_WORSE_REQUIRED} required "
        "against each).", "",
        *[f"- {x}" for x in reasons], *([""] if reasons else []),
        "Written by `scripts/spikes/maxim-bread-blind.py gate`; the rule is in `change.md` (2026-12-14, second blind "
        "gate). Quality is MAXIM's side: `maxim-*` means MAXIM preferred, `bread-*` Bread preferred. Fidelity is "
        "judged against the original; the worse MAXIM side of a photo's two pairs counts.", "",
        "| Photo | vs bread-auto | vs bread-fixed | MAXIM fidelity (auto / fixed) | Worst | Bread fidelity (auto / fixed) |",
        "| --- | --- | --- | --- | --- | --- |",
    ]
    for pid, p in photos.items():
        a, f = p["vs_bread-auto"], p["vs_bread-fixed"]
        lines.append(f"| {pid} | {a['quality']} | {f['quality']} | {a['maxim_fidelity']['level']} / "
                     f"{f['maxim_fidelity']['level']} | {p['worst_maxim_fidelity']} | "
                     f"{a['bread_fidelity']['level']} / {f['bread_fidelity']['level']} |")
    evidence = []
    for pid, p in photos.items():
        for ref in REFS:
            row = p[f"vs_{ref}"]
            for who, f in (("MAXIM side", row["maxim_fidelity"]), ("Bread side", row["bread_fidelity"])):
                for c in f["crops"]:
                    evidence.append(f"- {pid}, {who} vs {ref}: x {c['x']}, y {c['y']}, {c['w']}×{c['h']} — "
                                    f"{f['reason'].strip() or '(no reason)'}")
                if f["reason"].strip() and not f["crops"]:
                    evidence.append(f"- {pid}, {who} vs {ref}: {f['reason'].strip()}")
    if evidence:
        lines += ["", "## Crops and reasons", "", "Pixels of the shown size, half-open `[x, x+w) × [y, y+h)`.", "",
                  *evidence]
    OUT_MD.write_text("\n".join(lines) + "\n")
    print(f"{verdict}: MAXIM preferred or tied — {counts}"
          + (f"; MAXIM fidelity loss on {', '.join(fidelity_fail)}" if fidelity_fail else "")
          + f"\nwrote {rel(OUT_MD)}")
    return 0 if verdict == "PASS" else 1


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("mode", choices=("prepare", "build", "gate"))
    ap.add_argument("--set", dest="set_id")
    ap.add_argument("--export", type=Path)
    a = ap.parse_args()
    if a.mode != "prepare" and not (a.set_id and mb.SET_ID.fullmatch(a.set_id)):
        ap.error(f"{a.mode} needs --set matching {mb.SET_ID.pattern}")
    if a.mode == "gate" and a.export is None:
        ap.error("gate needs --export <ratings.json>")
    try:
        if a.mode == "prepare":
            return prepare()
        return build(a.set_id) if a.mode == "build" else gate(a.set_id, a.export)
    except Blocked as e:
        print(f"BLOCKED: {e}")
        return 3


if __name__ == "__main__":
    sys.exit(main())
