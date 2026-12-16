#!/usr/bin/env python3
"""Blind check of the deliverable MAXIM recipe and of the exposure confound (change `maxim-cloud-path`).

  python3 scripts/spikes/maxim-recipe-blind.py prepare
  python3 scripts/spikes/maxim-recipe-blind.py build --set <set_id>
  python3 scripts/spikes/maxim-recipe-blind.py score --set <set_id> --export <ratings.json>

The frame (context/changes/maxim-cloud-path/frame.md) found that gate 2's win over Bread is carried
mostly by Local's gamma, and that the only recipe that fits one prediction per job (shrink to
Bread's size, one MAXIM call, then the gamma) is not the recipe gate 2 rated (1024 tiles over the
full frame, the gamma, then the shrink). Owner, 2026-12-16: verify first, all three parts below.

prepare: for each of the eight tuning photos, at gate 2's Bread size (maxim-spike/bread/prep.json),
writes under test-photos/private/maxim-cloud-path-spike/arms/:
  one-call/<id>.png      the one-call MAXIM output for that size, through the photo's Local gamma LUT
  control-full/<id>.png  Local gamma without any denoise (S-19's control-full), Lanczos to that size
and prep.json with every hash. `maxim-gamma`, `bread-auto`, `bread-fixed` and `original` are gate
2's own shown images, verified against gate 2's prep.json.

build: 32 pairs, the eight photos x
  part 1  one-call     vs maxim-gamma
  part 2  control-full vs bread-auto, control-full vs bread-fixed
  part 3  control-full vs maxim-gamma
shuffled together, sides drawn at random, in the S-20 viewer's form (maxim-blind.py's secrets,
stored-deflate PNGs, one mtime, manifest.js, the key). The seal, with the rules below, is written
once to context/changes/maxim-cloud-path/evaluations/verify-sealed.md before any rating.

score: checks the seal, manifest, key and export as gate 2 did (BLOCKED on a missing answer, an
`uncertain` level, or a significant/severe level without a crop and a reason), then applies:
  part 1  HOLDS if one-call is preferred or tied on at least 6 of 8 photos and no one-call side is
          rated significant or severe; otherwise DOES NOT HOLD.
  part 2  EXPOSURE ALONE PASSES gate 2's rule if control-full is preferred or tied on at least 6 of
          8 photos against each Bread arm and no control-full side is significant or severe.
  part 3  DENOISE PREFERRED AT BREAD SIZE if maxim-gamma is preferred (not tied) on at least 6 of 8
          photos with no significant or severe maxim-gamma side; otherwise NO CONSISTENT PREFERENCE.
Writes evaluations/verify.json, verify.md and verify-ratings.json (write-once).

No network and no paid calls (the one-call outputs came from scripts/spikes/maxim-denoise.py's
predict_one with this change's own ledger). Exit: 0 prepared, built or scored; 2 usage; 3 BLOCKED.
"""

from __future__ import annotations

import argparse
import datetime as dt
import importlib.util
import json
import os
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
_spec = importlib.util.spec_from_file_location("maxim_blind", HERE / "maxim-blind.py")
mb = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(mb)
md = mb.md
need, Blocked, sha_file, rel, decode = mb.need, mb.Blocked, mb.sha_file, mb.rel, mb.decode

GATE2_PREP = md.PRIV / "maxim-spike" / "bread" / "prep.json"
SPIKE = md.PRIV / "maxim-cloud-path-spike"
ARMS = SPIKE / "arms"
PREP = SPIKE / "prep.json"
EVAL = ROOT / "context" / "changes" / "maxim-cloud-path" / "evaluations"
SEAL = EVAL / "verify-sealed.md"
OUT_JSON, OUT_MD, OUT_RATINGS = (EVAL / n for n in ("verify.json", "verify.md", "verify-ratings.json"))
PAIRS = (  # (part, treatment arm, reference arm)
    ("part1", "one-call", "maxim-gamma"),
    ("part2", "control-full", "bread-auto"),
    ("part2", "control-full", "bread-fixed"),
    ("part3", "maxim-gamma", "control-full"),
)
NOT_WORSE = ("clear", "slight", "tie")
REQUIRED = 6


def one_call_raw(pid: str, size: list) -> Path:
    w, h = size
    d = SPIKE / (f"one-call-{pid}-{w}x{h}-1" if pid == "S17-04" else f"one-call-{pid}-{w}x{h}")
    meta = json.loads((d / "meta.json").read_text())
    need(meta["status"] == "succeeded" and meta["version"] == md.VERSION and meta["mode"] == "Image Denoising",
         f"{pid}: {rel(d)} is not a succeeded Image Denoising run of the pinned version")
    out = d / "output.png"
    need(sha_file(out) == meta["output"]["sha256"], f"{pid}: {rel(out)} does not match its meta.json")
    return out


def prepare() -> int:
    g2 = json.loads(GATE2_PREP.read_text())["photos"]
    for sub in ("one-call", "control-full"):
        (ARMS / sub).mkdir(parents=True, exist_ok=True)
    photos = {}
    for pid in md.TUNING:
        e = g2[pid]
        size = e["size"]
        refs = {k: ROOT / a["path"] for k, a in e["arms"].items()}
        for k, a in e["arms"].items():
            need(sha_file(refs[k]) == a["sha256"], f"{pid}: gate 2's {k} changed since its prepare")
        lut = md.gamma_lut(pid)  # exits unless control-full is exactly this LUT of the decoded PNG
        raw = one_call_raw(pid, size)
        px, _ = decode(raw)
        need([px.shape[1], px.shape[0]] == size, f"{pid}: one-call output is {px.shape[1]}x{px.shape[0]}, not {size}")
        paths = {"one-call": ARMS / "one-call" / f"{pid}.png", "control-full": ARMS / "control-full" / f"{pid}.png"}
        Image.fromarray(lut[px]).save(paths["one-call"], "PNG")
        ctl, _ = decode(md.PRIV / "s19" / "arms" / "control-full" / f"{pid}.png")
        Image.fromarray(ctl).resize(tuple(size), Image.LANCZOS).save(paths["control-full"], "PNG")
        photos[pid] = {"size": size, "one_call_raw": {"path": rel(raw), "sha256": sha_file(raw)},
                       "arms": {k: {"path": rel(p), "sha256": sha_file(p)} for k, p in paths.items()}
                       | {k: {"path": a["path"], "sha256": a["sha256"]} for k, a in e["arms"].items()}}
        print(f"{pid}: {size[0]}x{size[1]}", flush=True)
    PREP.write_text(json.dumps({"gate2_prep_sha256": sha_file(GATE2_PREP), "photos": photos}, indent=1) + "\n")
    print(f"wrote {rel(PREP)}")
    return 0


def seal_text(set_id: str, digest: str, key_sha: str) -> str:
    return f"""# maxim-cloud-path — blind verification seal (one-call recipe, exposure confound)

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
    need(not SEAL.exists(), f"{rel(SEAL)} exists: this check is built once")
    prep = json.loads(PREP.read_text())
    srcs = {}
    for pid in md.TUNING:
        arms = prep["photos"][pid]["arms"]
        for k, a in arms.items():
            need(sha_file(ROOT / a["path"]) == a["sha256"], f"{pid}: {a['path']} changed since prepare")
        srcs[pid] = {k: ROOT / a["path"] for k, a in arms.items()}
    r = secrets.SystemRandom()
    pairs = [(pid, *p) for pid in md.TUNING for p in PAIRS]
    r.shuffle(pairs)
    tmp = Path(tempfile.mkdtemp(prefix=f".{set_id}-", dir=mb.SETS))
    try:
        items, key_items = [], {}
        for n, (pid, part, arm, ref) in enumerate(pairs, 1):
            item = f"p{n:02d}"
            tside = r.choice(("A", "B"))
            rside = "B" if tside == "A" else "A"
            ks = {"original": mb.write_copy(srcs[pid]["original"], tmp / f"{item}-original.png")}
            for side in ("A", "B"):
                ks[side] = mb.write_copy(srcs[pid][arm if side == tside else ref], tmp / f"{item}-{side}.png")
            items.append({"id": item, "photo": pid,
                          "original": {"src": f"{item}-original.png", "dimensions": ks["original"]["dimensions"]},
                          "images": {"A": {"src": f"{item}-A.png"}, "B": {"src": f"{item}-B.png"}}})
            key_items[item] = {"photo": pid, "part": part, "treatment": arm, "reference": ref,
                               "sides": {tside: {"arm": arm}, rside: {"arm": ref}}, "sources": ks}
            print(f"{item}: written", flush=True)
        payload = {"set_id": set_id, "kind": "gate", "items": items}
        digest = mb.canonical_digest(payload)
        payload["set_digest"] = digest
        (tmp / "manifest.js").write_text(
            "window.S20_SET = " + json.dumps(payload, sort_keys=True, indent=1, ensure_ascii=False) + ";\n")
        key = {"set_id": set_id, "kind": "gate", "set_digest": digest,
               "built_at": dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
               "model": {"name": "google-research/maxim", "version": md.VERSION, "mode": "Image Denoising"},
               "arms": {"one-call": "Lanczos to Bread's size, one MAXIM call, Local gamma LUT",
                        "maxim-gamma": "gate 2's shown image: 1024 tiles over the full frame, Local gamma, Lanczos",
                        "control-full": "Local gamma, no denoise, Lanczos to Bread's size",
                        "bread-auto": "gate 2's bread-auto", "bread-fixed": "gate 2's bread-fixed"},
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
    EVAL.mkdir(parents=True, exist_ok=True)
    text = seal_text(set_id, digest, key_sha)
    SEAL.write_text(text)
    line = mb.SEAL_LINE.search(text).group(0)
    try:
        subprocess.run(["wl-copy"], input=line.encode(), check=True, timeout=10,
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        copied = " (copied to the clipboard)"
    except (OSError, subprocess.SubprocessError):
        copied = ""
    print(f"\nbuilt {len(items)} pairs in {rel(final)}\nseal: {rel(SEAL)}{copied}\n"
          f"viewer: {mb.VIEWER}?set={set_id}")
    return 0


def score(set_id: str, export: Path) -> int:
    need(not OUT_JSON.exists(), f"{rel(OUT_JSON)} exists: the check is scored once")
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
        tside = next(s for s, v in k["sides"].items() if v["arm"] == k["treatment"])
        rside = "B" if tside == "A" else "A"
        q = ratings[item]["quality"]
        if q == "tie":
            pref = "tie"
        else:
            side, strength = q.split("-")
            pref = ("treatment-" if side == tside else "reference-") + strength
        rows[(k["photo"], k["treatment"], k["reference"])] = {
            "pair": item, "part": k["part"], "treatment_side": tside, "preference": pref,
            "treatment_fidelity": ratings[item]["fidelity"][tside],
            "reference_fidelity": ratings[item]["fidelity"][rside]}
    need(len(rows) == len(md.TUNING) * len(PAIRS), "the key does not cover every photo in every comparison")

    def not_worse(p):
        return p == "tie" or p.startswith("treatment-")

    def bad(f):
        return mb.SEVERITY.get(f["level"], 0) >= mb.SEVERITY["significant"]

    out = {}
    # part 1
    r1 = [rows[(pid, "one-call", "maxim-gamma")] for pid in md.TUNING]
    n1 = sum(not_worse(r["preference"]) for r in r1)
    f1 = [pid for pid, r in zip(md.TUNING, r1) if bad(r["treatment_fidelity"])]
    out["part1"] = {"verdict": "HOLDS" if n1 >= REQUIRED and not f1 else "DOES NOT HOLD",
                    "one_call_preferred_or_tied": n1, "one_call_fidelity_loss": f1}
    # part 2
    n2 = {ref: sum(not_worse(rows[(pid, "control-full", ref)]["preference"]) for pid in md.TUNING)
          for ref in ("bread-auto", "bread-fixed")}
    f2 = sorted({pid for pid in md.TUNING for ref in n2 if bad(rows[(pid, "control-full", ref)]["treatment_fidelity"])})
    out["part2"] = {"verdict": "EXPOSURE ALONE PASSES" if min(n2.values()) >= REQUIRED and not f2
                    else "EXPOSURE ALONE DOES NOT PASS",
                    "control_preferred_or_tied": n2, "control_fidelity_loss": f2}
    # part 3
    r3 = [rows[(pid, "maxim-gamma", "control-full")] for pid in md.TUNING]
    n3 = sum(r["preference"].startswith("treatment-") for r in r3)
    ties3 = sum(r["preference"] == "tie" for r in r3)
    f3 = [pid for pid, r in zip(md.TUNING, r3) if bad(r["treatment_fidelity"])]
    out["part3"] = {"verdict": "DENOISE PREFERRED AT BREAD SIZE" if n3 >= REQUIRED and not f3
                    else "NO CONSISTENT PREFERENCE",
                    "maxim_preferred": n3, "ties": ties3, "control_preferred": len(md.TUNING) - n3 - ties3,
                    "maxim_fidelity_loss": f3}

    report = {"set_id": set_id, "set_digest": digest, "key_sha256": key_sha, "rated_on": ex.get("rated_on"),
              "arms": key["arms"], "parts": out,
              "rows": [{"photo": p, "treatment": t, "reference": ref, **v} for (p, t, ref), v in sorted(rows.items())]}
    shutil.copyfile(export, OUT_RATINGS)
    OUT_JSON.write_text(json.dumps(report, indent=1, ensure_ascii=False) + "\n")

    lines = ["# maxim-cloud-path — blind verification result", "",
             f"- **Part 1, one-call vs rated:** {out['part1']['verdict']} — one-call preferred or tied on "
             f"{n1} of 8 ({REQUIRED} required); one-call fidelity loss: {', '.join(f1) or 'none'}.",
             f"- **Part 2, exposure alone vs Bread:** {out['part2']['verdict']} — control-full preferred or tied "
             f"{n2['bread-auto']} of 8 against bread-auto and {n2['bread-fixed']} of 8 against bread-fixed "
             f"({REQUIRED} required against each); control-full fidelity loss: {', '.join(f2) or 'none'}.",
             f"- **Part 3, denoise at Bread's size:** {out['part3']['verdict']} — maxim-gamma preferred on {n3}, "
             f"tied on {ties3}, control preferred on {out['part3']['control_preferred']}; "
             f"maxim-gamma fidelity loss: {', '.join(f3) or 'none'}.", "",
             "Written by `scripts/spikes/maxim-recipe-blind.py score`; the rules are in `evaluations/verify-sealed.md`. "
             "`treatment-*` means the first-named arm was preferred.", "",
             "| Photo | Comparison | Preference | Treatment fidelity | Reference fidelity |",
             "| --- | --- | --- | --- | --- |"]
    for (p, t, ref), v in sorted(rows.items()):
        lines.append(f"| {p} | {t} vs {ref} | {v['preference']} | {v['treatment_fidelity']['level']} | "
                     f"{v['reference_fidelity']['level']} |")
    evidence = []
    for (p, t, ref), v in sorted(rows.items()):
        for who, f in ((t, v["treatment_fidelity"]), (ref, v["reference_fidelity"])):
            for c in f.get("crops", []):
                evidence.append(f"- {p}, {who} side of {t} vs {ref}: x {c['x']}, y {c['y']}, {c['w']}×{c['h']} — "
                                f"{str(f.get('reason', '')).strip() or '(no reason)'}")
            if str(f.get("reason", "")).strip() and not f.get("crops"):
                evidence.append(f"- {p}, {who} side of {t} vs {ref}: {f['reason'].strip()}")
    if evidence:
        lines += ["", "## Crops and reasons", "", "Pixels of the shown size, half-open `[x, x+w) × [y, y+h)`.", "",
                  *evidence]
    OUT_MD.write_text("\n".join(lines) + "\n")
    print("\n".join(lines[2:5]) + f"\nwrote {rel(OUT_MD)}")
    return 0


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("mode", choices=("prepare", "build", "score"))
    ap.add_argument("--set", dest="set_id")
    ap.add_argument("--export", type=Path)
    a = ap.parse_args()
    if a.mode != "prepare" and not (a.set_id and mb.SET_ID.fullmatch(a.set_id)):
        ap.error(f"{a.mode} needs --set matching {mb.SET_ID.pattern}")
    if a.mode == "score" and a.export is None:
        ap.error("score needs --export <ratings.json>")
    try:
        if a.mode == "prepare":
            return prepare()
        return build(a.set_id) if a.mode == "build" else score(a.set_id, a.export)
    except Blocked as e:
        print(f"BLOCKED: {e}")
        return 3


if __name__ == "__main__":
    sys.exit(main())
