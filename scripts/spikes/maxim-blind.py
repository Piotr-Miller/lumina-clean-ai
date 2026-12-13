#!/usr/bin/env python3
"""Blind rating of MAXIM's full-frame arm (change `maxim-denoise-spike`), on S-20's viewer and rule.

  python3 scripts/spikes/maxim-blind.py build --set <set_id>
  python3 scripts/spikes/maxim-blind.py gate  --set <set_id> --export <ratings.json>

build: 16 pairs, the eight tuning photos x {maxim-gamma vs control-full, maxim-gamma vs real Local}.
The MAXIM side and the pair order are drawn with `secrets`. It writes test-photos/private/s20/<set_id>/
(the folder the S-20 viewer loads from): metadata-free RGB PNGs with stored deflate, so a file's
size depends only on its dimensions, every file with one fixed mtime, `manifest.js`
(`window.S20_SET`) and the key `.key-do-not-open.json`. It writes the seal file
`context/changes/maxim-denoise-spike/evaluations/gate-sealed.md` (write-once) and prints its
`S20-SEAL` line.

Every source is verified first: the decoded PNG against its record; `control-full` as Local's gamma
LUT of it (exactly); MAXIM's stitched output against its meta and the decoded input; `maxim-gamma`
as the same LUT applied to that output (exactly); real Local's JPEG by dimensions and ICC.

gate: only after the owner's export. Checks the export against the manifest and the key against
the seal, then applies the rule fixed in change.md (2026-12-13), which is S-20 step 1b's:
BLOCKED on a missing answer, `uncertain`, or a significant/severe level without crop and reason;
FAIL below 6 of 8 wins against control-full or on significant/severe MAXIM fidelity loss (the
worse of a photo's two pairs); PASS otherwise. Writes evaluations/gate.json, gate.md and
gate-ratings.json (write-once).

No network and no paid calls. Exit: 0 built or PASS; 1 FAIL; 2 usage; 3 BLOCKED.
"""

from __future__ import annotations

import argparse
import datetime as dt
import hashlib
import importlib.util
import json
import os
import re
import secrets
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

import numpy as np
from PIL import Image

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
_spec = importlib.util.spec_from_file_location("maxim_denoise", HERE / "maxim-denoise.py")
md = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(md)

PRIV = md.PRIV
SETS = PRIV / "s20"
EVAL = ROOT / "context" / "changes" / "maxim-denoise-spike" / "evaluations"
SEAL = EVAL / "gate-sealed.md"
VIEWER = "context/archive/2026-11-03-cloud-classical-denoise/references/compare-s20.html"
KEY_NAME = ".key-do-not-open.json"
SET_ID = re.compile(r"^[a-z0-9][a-z0-9-]{0,63}$")
COMPRESS_LEVEL = 0  # as S-20: at any real level the smoother side compresses smaller and its size names it
FILE_TIME_NS = 1_793_836_800 * 1_000_000_000  # as S-20: one mtime for every file, so timestamps order nothing
SRGB_ICC_SHA256 = {"12afb4d9953adee0607d347daee5b78b18d6b3cab2d572b88970703f5edb37bc"}  # the app's sRGB (S-20)
ARM = "maxim-gamma"
REFS = ("control-full", "local")
QUALITY = ("A-clear", "A-slight", "tie", "B-slight", "B-clear")
LEVELS = ("none", "minor", "significant", "severe", "uncertain")
SEVERITY = {"none": 0, "minor": 1, "significant": 2, "severe": 3}
NEEDS_EVIDENCE = ("significant", "severe")
PHOTOS_REQUIRED, WINS_REQUIRED = 8, 6
SEAL_LINE = re.compile(
    r"^S20-SEAL kind=gate set_id=([a-z0-9][a-z0-9-]{0,63}) set_digest=([0-9a-f]{64}) key_sha256=([0-9a-f]{64})$", re.M)


class Blocked(Exception):
    pass


def need(cond: bool, msg: str) -> None:
    if not cond:
        raise Blocked(msg)


def sha_bytes(b: bytes) -> str:
    return hashlib.sha256(b).hexdigest()


def sha_file(p: Path) -> str:
    h = hashlib.sha256()
    with open(p, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def rel(p: Path) -> str:
    return str(Path(p).resolve().relative_to(ROOT))


def decode(path: Path) -> tuple[np.ndarray, str | None]:
    with Image.open(path) as im:
        im.load()
        need(im.mode == "RGB", f"{rel(path)} is {im.mode}, not RGB")
        icc = im.info.get("icc_profile")
        return np.asarray(im), (sha_bytes(icc) if icc else None)


# ---------------------------------------------------------------- build


def sources(pid: str) -> dict:
    """Every rater-facing source of one photo, verified. Returns their paths."""
    dec_path = md.decoded(pid)  # exits unless the PNG matches its record
    lut = md.gamma_lut(pid)  # exits unless control-full is exactly this LUT of the decoded PNG
    dec, icc = decode(dec_path)
    need(icc is None, f"{pid}: the decoded PNG carries an ICC profile")
    out_dir = md.OUT / f"full-{pid}"
    meta = json.loads((out_dir / "meta.json").read_text())
    need(meta.get("tiled") is True and meta.get("version") == md.VERSION and meta.get("mode") == "Image Denoising",
         f"{pid}: full-frame meta is not the tiled MAXIM denoise run")
    need(meta.get("input_sha256") == sha_file(dec_path), f"{pid}: MAXIM ran on other decoded bytes")
    need(meta["output"]["sha256"] == sha_file(out_dir / "output.png"), f"{pid}: MAXIM output differs from its meta")
    mx, _ = decode(out_dir / "output.png")
    need(mx.shape == dec.shape, f"{pid}: MAXIM output {mx.shape} vs decoded {dec.shape}")
    arm_path = md.OUT / "arms" / ARM / f"{pid}.png"
    arm, _ = decode(arm_path)
    need(np.array_equal(arm, lut[mx]), f"{pid}: {ARM} is not Local's gamma LUT of MAXIM's output")
    del mx, arm
    local_path = PRIV / "s19" / "local" / f"{pid}.jpg"
    loc, licc = decode(local_path)
    need(loc.shape == dec.shape, f"{pid}: real Local is {loc.shape[:2]}, decoded {dec.shape[:2]}")
    need(licc is None or licc in SRGB_ICC_SHA256, f"{pid}: real Local carries an ICC profile other than the app's sRGB")
    ctl_path = PRIV / "s19" / "arms" / "control-full" / f"{pid}.png"
    return {"original": dec_path, "control-full": ctl_path, ARM: arm_path, "local": local_path}


def write_copy(src: Path, out: Path) -> dict:
    """Re-encode a source as a metadata-free RGB PNG and check the copy decodes to the same pixels."""
    pixels, _ = decode(src)
    digest = sha_bytes(pixels.tobytes())
    Image.fromarray(pixels).save(out, "PNG", compress_level=COMPRESS_LEVEL)
    del pixels
    back, _ = decode(out)
    need(sha_bytes(back.tobytes()) == digest, f"{out.name} does not decode to its source's pixels")
    return {"path": rel(src), "sha256": sha_file(src), "pixels_sha256": digest,
            "dimensions": [int(back.shape[1]), int(back.shape[0])], "presentation": out.name,
            "presentation_sha256": sha_file(out)}


def canonical_digest(payload: dict) -> str:
    body = {k: v for k, v in payload.items() if k != "set_digest"}
    return sha_bytes(json.dumps(body, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode("utf-8"))


def seal_text(set_id: str, digest: str, key_sha: str) -> str:
    return f"""# maxim-denoise-spike — blind gate seal

Built by `scripts/spikes/maxim-blind.py build`. The rule is fixed in
`context/changes/maxim-denoise-spike/change.md` (2026-12-13, blind rating). The viewer reads
exactly one machine line:

```text
S20-SEAL kind=gate set_id={set_id} set_digest={digest} key_sha256={key_sha}
```

## Human control

I open the set `{set_id}` only through `{VIEWER}`, and I do not open its key or list its folder
before my ratings are exported. This is a procedural commitment, not technical proof that nothing
was opened earlier.
"""


def build(set_id: str) -> int:
    final = SETS / set_id
    need(not os.path.lexists(final), f"{rel(final)} exists: a set_id is never reused")
    need(not SEAL.exists(), f"{rel(SEAL)} exists: this change has one gate")
    srcs = {}
    for pid in md.TUNING:
        srcs[pid] = sources(pid)
        print(f"{pid}: sources verified", flush=True)
    r = secrets.SystemRandom()
    pairs = [(pid, ref) for pid in md.TUNING for ref in REFS]
    r.shuffle(pairs)
    SETS.mkdir(parents=True, exist_ok=True)
    tmp = Path(tempfile.mkdtemp(prefix=f".{set_id}-", dir=SETS))
    try:
        items, key_items = [], {}
        for n, (pid, ref) in enumerate(pairs, 1):
            item = f"p{n:02d}"
            mside = r.choice(("A", "B"))
            rside = "B" if mside == "A" else "A"
            # Written in side order, never MAXIM first: write order shows in inode numbers.
            ks = {"original": write_copy(srcs[pid]["original"], tmp / f"{item}-original.png")}
            for side in ("A", "B"):
                ks[side] = write_copy(srcs[pid][ARM if side == mside else ref], tmp / f"{item}-{side}.png")
            items.append({"id": item, "photo": pid,
                          "original": {"src": f"{item}-original.png", "dimensions": ks["original"]["dimensions"]},
                          "images": {"A": {"src": f"{item}-A.png"}, "B": {"src": f"{item}-B.png"}}})
            key_items[item] = {"photo": pid, "comparison": ref,
                               "sides": {mside: {"arm": ARM}, rside: {"arm": ref}}, "sources": ks}
            print(f"{item}: written", flush=True)
        payload = {"set_id": set_id, "kind": "gate", "items": items}
        digest = canonical_digest(payload)
        payload["set_digest"] = digest
        (tmp / "manifest.js").write_text(
            "window.S20_SET = " + json.dumps(payload, sort_keys=True, indent=1, ensure_ascii=False) + ";\n")
        key = {"set_id": set_id, "kind": "gate", "set_digest": digest,
               "built_at": dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
               "treatment": {"arm": ARM, "model": "google-research/maxim", "version": md.VERSION,
                             "mode": "Image Denoising", "tile": md.TILE, "min_overlap": md.MIN_OVERLAP},
               "items": key_items}
        (tmp / KEY_NAME).write_text(json.dumps(key, sort_keys=True, indent=1) + "\n")
        key_sha = sha_file(tmp / KEY_NAME)
        for p in tmp.iterdir():
            os.utime(p, ns=(FILE_TIME_NS, FILE_TIME_NS))
        need(not os.path.lexists(final), f"{rel(final)} appeared during the build")
        os.rename(tmp, final)
    except BaseException:
        shutil.rmtree(tmp, ignore_errors=True)
        raise
    EVAL.mkdir(parents=True, exist_ok=True)
    text = seal_text(set_id, digest, key_sha)
    SEAL.write_text(text)
    line = SEAL_LINE.search(text).group(0)
    try:
        subprocess.run(["wl-copy"], input=line.encode(), check=True, timeout=10)
        copied = " (copied to the clipboard)"
    except (OSError, subprocess.SubprocessError):
        copied = ""
    print(f"\nbuilt {len(items)} pairs in {rel(final)}\nseal: {rel(SEAL)}{copied}\n{line}\n"
          f"viewer: {VIEWER}?set={set_id}")
    return 0


# ---------------------------------------------------------------- gate


def load_manifest(set_id: str) -> dict:
    text = (SETS / set_id / "manifest.js").read_text()
    prefix, suffix = "window.S20_SET = ", ";\n"
    need(text.startswith(prefix) and text.endswith(suffix), "manifest.js has an unexpected shape")
    return json.loads(text[len(prefix):-len(suffix)])


def valid_crop(c, dims) -> bool:
    return (isinstance(c, dict) and sorted(c) == ["h", "w", "x", "y"]
            and all(isinstance(c[k], int) for k in "xywh") and c["w"] >= 1 and c["h"] >= 1
            and c["x"] >= 0 and c["y"] >= 0 and c["x"] + c["w"] <= dims[0] and c["y"] + c["h"] <= dims[1])


def gate(set_id: str, export: Path) -> int:
    need(not (EVAL / "gate.json").exists(), "evaluations/gate.json exists: the gate is decided once")
    m = SEAL_LINE.search(SEAL.read_text()) if SEAL.exists() else None
    need(m is not None and m.group(1) == set_id, f"no seal for {set_id} in {rel(SEAL)}")
    digest, key_sha = m.group(2), m.group(3)
    M = load_manifest(set_id)
    need(M.get("set_digest") == digest and canonical_digest(M) == digest, "the manifest does not match its seal")
    need(sha_file(SETS / set_id / KEY_NAME) == key_sha, "the key does not match its seal")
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
        if r.get("quality") not in QUALITY:
            problems.append(f"{item}: no quality answer")
        for s in ("A", "B"):
            f = (r.get("fidelity") or {}).get(s) or {}
            lvl = f.get("level")
            if lvl not in LEVELS:
                problems.append(f"{item} {s}: no fidelity level")
            elif lvl == "uncertain":
                problems.append(f"{item} {s}: uncertain")
            elif lvl in NEEDS_EVIDENCE and not (f.get("crops") and str(f.get("reason", "")).strip()):
                problems.append(f"{item} {s}: {lvl} without a crop and a reason")
            if not all(valid_crop(c, dims[item]) for c in f.get("crops", [])):
                problems.append(f"{item} {s}: a crop outside the image")
    if problems:
        print("BLOCKED:\n  " + "\n  ".join(problems))
        return 3

    key = json.loads((SETS / set_id / KEY_NAME).read_text())
    rows: dict = {}
    for item, k in key["items"].items():
        mside = next(s for s, v in k["sides"].items() if v["arm"] == ARM)
        rside = "B" if mside == "A" else "A"
        q = ratings[item]["quality"]
        if q == "tie":
            pref = "tie"
        else:
            side, strength = q.split("-")
            pref = ("maxim-" if side == mside else "reference-") + strength
        rows.setdefault(k["photo"], {})[k["comparison"]] = {
            "pair": item, "maxim_side": mside, "quality": pref,
            "maxim_fidelity": ratings[item]["fidelity"][mside], "reference_fidelity": ratings[item]["fidelity"][rside]}
    need(sorted(rows) == sorted(md.TUNING) and all(sorted(v) == sorted(REFS) for v in rows.values()),
         "the key does not cover every photo against both references")

    wins, fidelity_fail, photos = 0, [], {}
    for pid in md.TUNING:
        c, lo = rows[pid]["control-full"], rows[pid]["local"]
        win = c["quality"] in ("maxim-slight", "maxim-clear")
        worst = max(c["maxim_fidelity"]["level"], lo["maxim_fidelity"]["level"], key=SEVERITY.get)
        wins += win
        if SEVERITY[worst] >= SEVERITY["significant"]:
            fidelity_fail.append(pid)
        photos[pid] = {"vs_control": c, "vs_local": lo, "win": win, "worst_maxim_fidelity": worst}
    reasons = []
    if wins < WINS_REQUIRED:
        reasons.append(f"{wins} of {PHOTOS_REQUIRED} wins against control-full, {WINS_REQUIRED} required")
    if fidelity_fail:
        reasons.append(f"significant or severe MAXIM fidelity loss on {', '.join(fidelity_fail)}")
    verdict = "FAIL" if reasons else "PASS"
    report = {"verdict": verdict, "wins": wins, "wins_required": WINS_REQUIRED, "photos_required": PHOTOS_REQUIRED,
              "reasons": reasons, "set_id": set_id, "set_digest": digest, "key_sha256": key_sha,
              "rated_on": ex.get("rated_on"), "treatment": key["treatment"], "photos": photos}

    EVAL.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(export, EVAL / "gate-ratings.json")
    (EVAL / "gate.json").write_text(json.dumps(report, indent=1, ensure_ascii=False) + "\n")
    lines = [
        "# maxim-denoise-spike — blind gate verdict", "",
        f"**Verdict: {verdict}.** Wins against `control-full`: {wins} of {PHOTOS_REQUIRED} ({WINS_REQUIRED} required).", "",
        *[f"- {x}" for x in reasons], *([""] if reasons else []),
        "Written by `scripts/spikes/maxim-blind.py gate`; the rule is in `change.md` (2026-12-13, blind rating). "
        "Quality is MAXIM's side: `maxim-*` means MAXIM preferred; the Local pair is diagnostic. Fidelity is judged "
        "against the original; the worse MAXIM side of a photo's two pairs counts.", "",
        "| Photo | vs control | vs Local | MAXIM fidelity (control / Local) | Worst | Reference fidelity (control / Local) |",
        "| --- | --- | --- | --- | --- | --- |",
    ]
    for pid, p in photos.items():
        c, lo = p["vs_control"], p["vs_local"]
        lines.append(f"| {pid} | {c['quality']} | {lo['quality']} | {c['maxim_fidelity']['level']} / "
                     f"{lo['maxim_fidelity']['level']} | {p['worst_maxim_fidelity']} | "
                     f"{c['reference_fidelity']['level']} / {lo['reference_fidelity']['level']} |")
    evidence = []
    for pid, p in photos.items():
        for comp, row in (("control-full", p["vs_control"]), ("local", p["vs_local"])):
            for who, f in (("MAXIM side", row["maxim_fidelity"]), ("reference side", row["reference_fidelity"])):
                for c in f["crops"]:
                    evidence.append(f"- {pid}, {who} vs {comp}: x {c['x']}, y {c['y']}, {c['w']}×{c['h']} — "
                                    f"{f['reason'].strip() or '(no reason)'}")
                if f["reason"].strip() and not f["crops"]:
                    evidence.append(f"- {pid}, {who} vs {comp}: {f['reason'].strip()}")
    if evidence:
        lines += ["", "## Crops and reasons", "", "Source pixels, half-open `[x, x+w) × [y, y+h)`.", "", *evidence]
    (EVAL / "gate.md").write_text("\n".join(lines) + "\n")
    print(f"{verdict}: {wins} of {PHOTOS_REQUIRED} wins against control-full ({WINS_REQUIRED} required)"
          + (f"; MAXIM fidelity loss on {', '.join(fidelity_fail)}" if fidelity_fail else "")
          + f"\nwrote {rel(EVAL / 'gate.md')}")
    return 0 if verdict == "PASS" else 1


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("mode", choices=("build", "gate"))
    ap.add_argument("--set", required=True, dest="set_id")
    ap.add_argument("--export", type=Path)
    a = ap.parse_args()
    if not SET_ID.fullmatch(a.set_id):
        ap.error(f"--set must match {SET_ID.pattern}")
    if a.mode == "gate" and a.export is None:
        ap.error("gate needs --export <ratings.json>")
    try:
        return build(a.set_id) if a.mode == "build" else gate(a.set_id, a.export)
    except Blocked as e:
        print(f"BLOCKED: {e}")
        return 3


if __name__ == "__main__":
    sys.exit(main())
