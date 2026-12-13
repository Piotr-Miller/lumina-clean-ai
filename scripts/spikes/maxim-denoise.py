#!/usr/bin/env python3
"""Paid spike: google-research/maxim on Replicate against S-20's arms (change maxim-denoise-spike).

Owner consent 2026-12-13: four calls on licensed tuning photos, cap $0.50; then full frames of
the eight tuning photos, cap raised to $1.20 for the whole spike. Crop inputs are
1024 x 1024 full-resolution crops of S-20's decoded sRGB PNGs (no ICC; MAXIM's predictor reads
`.convert("RGB")` and ignores profiles). 1024 is a multiple of 64, so the predictor pads nothing.

  set -a; . ~/.config/lumina-s19.env; set +a
  python3 scripts/spikes/maxim-denoise.py run [call-id ...]   # paid; skips a call with meta.json
  python3 scripts/spikes/maxim-denoise.py analyze             # free; metrics and comparison sheets
  python3 scripts/spikes/maxim-denoise.py tiles [--max-s 150] S17-03 ...    # paid; whole frames as 1024 tiles
  python3 scripts/spikes/maxim-denoise.py analyze-full        # free; maxim-gamma arm and full-frame sheets

Every paid call is reserved in test-photos/private/maxim-spike/ledger.jsonl BEFORE any network
access at its maximum cost (420 s of T4 processing at $0.000225/s, after which the prediction is
cancelled). A reservation without a result keeps its full bound, so an interrupted run can never
push the total past the cap. The key comes from REPLICATE_API_TOKEN and is never written.
"""

import datetime as dt
import hashlib
import io
import json
import os
import sys
import time
import urllib.error
import urllib.request
import uuid
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parents[2]
PRIV = ROOT / "test-photos" / "private"
OUT = PRIV / "maxim-spike"
LEDGER = OUT / "ledger.jsonl"

# Replicate's latest (and only listed) version, created 2022-04-23 (API read 2026-12-13).
VERSION = "494ca4d578293b4b93945115601b6a38190519da18467556ca223d219c3af9f9"
CAP_USD = 1.20  # owner 2026-12-13: $0.50 for the crops, raised to $1.20 for all eight full frames
T4_USD_PER_S = 0.000225  # https://replicate.com/pricing, read 2026-12-13
MAX_PROCESSING_S = 420
BOUND_USD = round(MAX_PROCESSING_S * T4_USD_PER_S, 4)

# (x0, y0) of a 1024 x 1024 crop in the decoded frame.
CROPS = {
    "S17-03": (2240, 576),  # aurora band with stars; holds S-20 1b's evidence box x 2608, y 1024, 304x274
    "S17-04": (1200, 880),  # sky, flagpole, pediment and fence bars
}
SIZE = 1024
CALLS = {
    "denoise-S17-03": ("S17-03", "Image Denoising"),
    "denoise-S17-04": ("S17-04", "Image Denoising"),
    "lowlight-S17-04": ("S17-04", "Image Enhancement (Low-light)"),
    "retouch-S17-04": ("S17-04", "Image Enhancement (Retouching)"),
}
# Full frames (owner 2026-12-13, "zrob pelne kadry"): S-20's eight tuning photos, the whole decoded PNG.
TUNING = ["S17-01", "S17-02", "S17-03", "S17-04", "S17-05", "S17-06", "S17-07", "S17-21"]
CALLS.update({f"full-{pid}": (pid, "Image Denoising") for pid in TUNING})


def sha256(b: bytes) -> str:
    return hashlib.sha256(b).hexdigest()


def now() -> str:
    return dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds")


def http(method, url, headers=None, body=None, timeout=600):
    # Replicate's Cloudflare answers urllib's default User-Agent with 403 "error code: 1010" on
    # POST /v1/predictions (2026-12-13), so every request names a generic client.
    headers = {"User-Agent": "lumina-spike/1.0", **(headers or {})}
    req = urllib.request.Request(url, data=body, method=method, headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return r.status, r.read()
    except urllib.error.HTTPError as e:
        return e.code, e.read()


def decoded(pid: str) -> Path:
    """S-20's decoded PNG, verified against its record's output hash."""
    src = PRIV / "s20" / "decoded" / f"{pid}.png"
    rec = json.loads((PRIV / "s20" / "decoded" / f"{pid}.json").read_text())
    if sha256(src.read_bytes()) != rec["output_sha256"]:
        sys.exit(f"{pid}: decoded PNG does not match its record")
    return src


def crop_input(pid: str) -> Path:
    """The 1024 x 1024 crop of S-20's decoded PNG."""
    dst = OUT / "inputs" / f"{pid}.png"
    if dst.exists():
        return dst
    src = decoded(pid)
    x0, y0 = CROPS[pid]
    dst.parent.mkdir(parents=True, exist_ok=True)
    Image.open(src).convert("RGB").crop((x0, y0, x0 + SIZE, y0 + SIZE)).save(dst)
    return dst


# ---------------------------------------------------------------- ledger

def ledger() -> list:
    if not LEDGER.exists():
        return []
    return [json.loads(l) for l in LEDGER.read_text().splitlines() if l.strip()]


def committed_usd() -> float:
    rows = ledger()
    done = {r["attempt"]: r for r in rows if r["kind"] == "result"}
    total = 0.0
    for r in rows:
        if r["kind"] != "reserve":
            continue
        res = done.get(r["attempt"])
        total += res["cost_usd"] if res and res.get("cost_usd") is not None else r["bound_usd"]
    return round(total, 6)


def append(row: dict) -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    with LEDGER.open("a") as f:
        f.write(json.dumps(row) + "\n")


# ---------------------------------------------------------------- Replicate

def predict_one(cid: str, mode: str, image: Path, d: Path, extra: dict, max_s: int) -> bool:
    """One paid prediction with its ledger rows; writes d/output.png and d/meta.json on success."""
    bound = round(max_s * T4_USD_PER_S, 4)
    spent = committed_usd()
    if spent + bound > CAP_USD + 1e-9:
        sys.exit(f"{cid}: refused, committed ${spent:.4f} + bound ${bound} > cap ${CAP_USD}")
    attempt = uuid.uuid4().hex
    append({"kind": "reserve", "attempt": attempt, "call": cid, "bound_usd": bound, "max_processing_s": max_s, "at": now(),
            "input_sha256": sha256(image.read_bytes()), "version": VERSION, "mode": mode})

    h = {"Authorization": "Bearer " + os.environ["REPLICATE_API_TOKEN"]}
    boundary = uuid.uuid4().hex
    body = (f'--{boundary}\r\nContent-Disposition: form-data; name="content"; filename="{image.name}"\r\n'
            f"Content-Type: image/png\r\n\r\n").encode() + image.read_bytes() + f"\r\n--{boundary}--\r\n".encode()
    t0 = time.time()
    status, raw = http("POST", "https://api.replicate.com/v1/files",
                       {**h, "Content-Type": f"multipart/form-data; boundary={boundary}"}, body)
    file = json.loads(raw)
    if status >= 300:
        append({"kind": "result", "attempt": attempt, "status": "error", "cost_usd": 0.0, "error": file, "at": now()})
        sys.exit(f"{cid}: file upload failed: {status} {file}")
    pred, processing_since, cancelled = {}, None, False
    try:
        status, raw = http("POST", "https://api.replicate.com/v1/predictions",
                           {**h, "Content-Type": "application/json", "Prefer": "wait=60"},
                           json.dumps({"version": VERSION, "input": {"model": mode, "image": file["urls"]["get"]}}).encode())
        try:
            pred = json.loads(raw)
        except ValueError:
            pred = {}
        if "id" not in pred:
            # No prediction id: either nothing was created or the reply was lost. The reservation
            # keeps its full bound (cost_usd None) until GET /v1/predictions shows which.
            append({"kind": "result", "attempt": attempt, "status": "create_failed", "cost_usd": None,
                    "http_status": status, "body": raw[:500].decode(errors="replace"), "at": now()})
            sys.exit(f"{cid}: create failed: HTTP {status}: {raw[:500].decode(errors='replace')!r}")
        while pred.get("status") in ("starting", "processing"):
            if time.time() - t0 > max_s + 1080:  # boot (up to 18 min) plus the processing limit
                http("POST", pred["urls"]["cancel"], h)
                print("  wall limit 1500 s reached: cancelled, stop polling")
                break
            if pred["status"] == "processing":
                processing_since = processing_since or time.time()
                if not cancelled and time.time() - processing_since > max_s:
                    http("POST", pred["urls"]["cancel"], h)
                    cancelled = True
            time.sleep(3)
            st, body = http("GET", pred["urls"]["get"], h)
            try:
                pred = json.loads(body)
            except ValueError:
                print(f"  poll: HTTP {st}, unparsed body, retrying")
                pred = {**pred, "status": "processing" if pred.get("status") == "processing" else "starting"}
    finally:
        http("DELETE", file["urls"]["get"], h)
    wall = round(time.time() - t0, 1)
    metrics = pred.get("metrics") or {}
    predict_s = metrics.get("predict_time")
    cost = round(predict_s * T4_USD_PER_S, 6) if predict_s is not None else None
    meta = {"call": cid, **extra, "mode": mode, "version": VERSION,
            "prediction_id": pred.get("id"), "status": pred.get("status"), "error": pred.get("error"),
            "metrics": metrics, "wall_s": wall, "cost_usd": cost, "input": str(image.relative_to(ROOT)),
            "input_sha256": sha256(image.read_bytes()), "at": now()}
    if pred.get("status") == "succeeded":
        url = pred["output"][0] if isinstance(pred["output"], list) else pred["output"]
        data = http("GET", url, timeout=300)[1]
        d.mkdir(parents=True, exist_ok=True)
        (d / "output.png").write_bytes(data)
        im = Image.open(io.BytesIO(data))
        meta["output"] = {"sha256": sha256(data), "bytes": len(data), "size": im.size, "mode": im.mode,
                          "icc_profile": bool(im.info.get("icc_profile"))}
        (d / "meta.json").write_text(json.dumps(meta, indent=1) + "\n")
    append({"kind": "result", "attempt": attempt, "status": pred.get("status"), "cost_usd": cost,
            "predict_time_s": predict_s, "wall_s": wall, "prediction_id": pred.get("id"), "at": now()})
    print(f"{cid}: {pred.get('status')}, predict {predict_s} s, wall {wall} s, ${cost}; "
          f"committed ${committed_usd():.4f} of ${CAP_USD}")
    if pred.get("status") != "succeeded":
        print(f"  error: {pred.get('error')}")
        return False
    return True


def run_call(cid: str, max_s: int = MAX_PROCESSING_S) -> None:
    pid, mode = CALLS[cid]
    if cid.startswith("full-"):
        sys.exit(f"{cid}: a whole frame does not fit one call (T4 OOM at 9.8 MP, 2026-12-13); run `tiles {pid}`")
    d = OUT / cid
    if (d / "meta.json").exists():
        print(f"{cid}: done before, skipped")
        return
    predict_one(cid, mode, crop_input(pid), d, {"photo": pid, "crop_xy": CROPS[pid], "size": SIZE}, max_s)


# A whole frame runs out of T4 memory in one call (full-S17-03, 9.8 MP, 2026-12-13), and a
# 1024 x 1024 crop runs, so whole frames go through 1024 tiles that overlap by at least 64 px,
# blended with a linear ramp over the overlap. MAXIM's attention spans its input, so a tile's
# output can differ slightly from what a whole-frame run would give; the ramp hides the seams.
TILE, MIN_OVERLAP = 1024, 64


def tile_starts(n: int) -> list:
    if n <= TILE:
        sys.exit(f"side {n} px is not larger than a tile")
    return list(range(0, n - TILE, TILE - MIN_OVERLAP)) + [n - TILE]


def run_tiles(pid: str, max_s: int) -> None:
    out_dir = OUT / f"full-{pid}"
    if (out_dir / "meta.json").exists():
        print(f"full-{pid}: done before, skipped")
        return
    src = Image.open(decoded(pid)).convert("RGB")
    W, H = src.size
    tdir = OUT / f"tiles-{pid}"
    (tdir / "inputs").mkdir(parents=True, exist_ok=True)
    tiles = [(x, y) for y in tile_starts(H) for x in tile_starts(W)]
    for x, y in tiles:
        d = tdir / f"{x}-{y}"
        if (d / "meta.json").exists():
            continue
        inp = tdir / "inputs" / f"{x}-{y}.png"
        if not inp.exists():
            src.crop((x, y, x + TILE, y + TILE)).save(inp)
        if not predict_one(f"tile-{pid}-{x}-{y}", "Image Denoising", inp, d,
                           {"photo": pid, "tile_xy": [x, y], "size": TILE}, max_s):
            sys.exit(f"{pid}: tile {x},{y} failed; rerun resumes from it")
    ramp = np.minimum(1.0, np.minimum(np.arange(TILE) + 0.5, TILE - np.arange(TILE) - 0.5) / MIN_OVERLAP)
    weight = np.outer(ramp, ramp)[..., None]
    acc = np.zeros((H, W, 3)); wsum = np.zeros((H, W, 1))
    cost = 0.0
    for x, y in tiles:
        d = tdir / f"{x}-{y}"
        meta = json.loads((d / "meta.json").read_text())
        cost += meta["cost_usd"]
        t = np.asarray(Image.open(d / "output.png").convert("RGB"), np.float64)
        acc[y:y + TILE, x:x + TILE] += t * weight
        wsum[y:y + TILE, x:x + TILE] += weight
    out = np.clip(np.round(acc / wsum), 0, 255).astype(np.uint8)
    out_dir.mkdir(parents=True, exist_ok=True)
    Image.fromarray(out).save(out_dir / "output.png")
    data = (out_dir / "output.png").read_bytes()
    (out_dir / "meta.json").write_text(json.dumps({
        "call": f"full-{pid}", "photo": pid, "mode": "Image Denoising", "version": VERSION, "tiled": True,
        "tile": TILE, "min_overlap": MIN_OVERLAP, "blend": "separable linear ramp over min_overlap",
        "tiles": len(tiles), "cost_usd": round(cost, 6), "input_sha256": sha256(decoded(pid).read_bytes()),
        "output": {"sha256": sha256(data), "bytes": len(data), "size": [W, H]}, "at": now()}, indent=1) + "\n")
    print(f"full-{pid}: stitched {len(tiles)} tiles, ${cost:.4f}; committed ${committed_usd():.4f} of ${CAP_USD}")


# ---------------------------------------------------------------- analysis (free)

def load(path: Path, pid: str, already_cropped=False) -> np.ndarray:
    im = Image.open(path).convert("RGB")
    if not already_cropped:
        x0, y0 = CROPS[pid]
        im = im.crop((x0, y0, x0 + SIZE, y0 + SIZE))
    return np.asarray(im)


def gamma_lut(pid: str) -> np.ndarray:
    """Local's gamma LUT for this photo, read back from S-20's decoded -> control-full pair.

    control-full is the decoded PNG through Local gamma at sigma 0, so every input value maps to
    one output value; the LUT is accepted only if it reproduces control-full exactly.
    """
    dec = np.asarray(Image.open(PRIV / "s20" / "decoded" / f"{pid}.png").convert("RGB"))
    ctl = np.asarray(Image.open(PRIV / "s19" / "arms" / "control-full" / f"{pid}.png").convert("RGB"))
    lut = np.full(256, -1, np.int32)
    for v in range(256):
        outs = np.unique(ctl[dec == v])
        if len(outs) > 1:
            sys.exit(f"{pid}: control-full is not a per-value LUT of decoded (value {v} -> {outs[:5]})")
        if len(outs) == 1:
            lut[v] = outs[0]
    known = np.where(lut >= 0)[0]
    lut = np.round(np.interp(np.arange(256), known, lut[known])).astype(np.uint8)
    if not np.array_equal(lut[dec], ctl):
        sys.exit(f"{pid}: derived LUT does not reproduce control-full")
    return lut


def star_metrics(arms_raw: dict) -> dict:
    """Noise and point-source retention in the pre-gamma domain, against the decoded crop."""
    from scipy.ndimage import gaussian_filter, maximum_filter
    from skimage.feature import peak_local_max
    from skimage.restoration import estimate_sigma

    def luma(a):
        a = a.astype(np.float64)
        return 0.2126 * a[..., 0] + 0.7152 * a[..., 1] + 0.0722 * a[..., 2]

    def dog(a):
        y = luma(a)
        return gaussian_filter(y, 1.0) - gaussian_filter(y, 3.0)

    def mad_sigma(x):
        return 1.4826 * float(np.median(np.abs(x - np.median(x))))

    ref = dog(arms_raw["decoded"])
    s_ref = mad_sigma(ref)
    peaks = peak_local_max(ref, min_distance=4, threshold_abs=5 * s_ref, exclude_border=8)
    amp_ref = ref[peaks[:, 0], peaks[:, 1]]
    snr = amp_ref / s_ref
    bands = {"5-10 sigma": (snr >= 5) & (snr < 10), "10-30 sigma": (snr >= 10) & (snr < 30), ">=30 sigma": snr >= 30}
    out = {"peaks": int(len(peaks)), "dog_sigma_decoded": round(s_ref, 3), "arms": {}}
    for name, a in arms_raw.items():
        d = dog(a)
        amp = maximum_filter(d, size=3)[peaks[:, 0], peaks[:, 1]]
        ret = amp / amp_ref
        row = {
            "noise_sigma_8bit": round(float(estimate_sigma(a.astype(np.float64), channel_axis=-1, average_sigmas=True)), 3),
            "dog_sigma": round(mad_sigma(d), 3),
        }
        # Point sources this arm shows (5 sigma of its own DoG noise) with no decoded peak within
        # 3 px: candidates for noise clumps turned into star-like dots. Their count is a pointer
        # for the eye, not proof: a denoiser may also lift a real star the decoded noise hid.
        s_own = mad_sigma(d)
        own = peak_local_max(d, min_distance=4, threshold_abs=5 * s_own, exclude_border=8)
        if len(own):
            from scipy.spatial import cKDTree
            dist, _ = cKDTree(peaks).query(own)
            row["own_peaks"] = int(len(own))
            row["own_peaks_without_decoded_match"] = int((dist > 3).sum())
        for b, m in bands.items():
            row[b] = {"n": int(m.sum()), "median_retention": round(float(np.median(ret[m])), 3) if m.any() else None,
                      "lost_below_half": int((ret[m] < 0.5).sum())}
        out["arms"][name] = row
    return out


def label(img: Image.Image, text: str) -> Image.Image:
    canvas = Image.new("RGB", (img.width, img.height + 28), (24, 24, 24))
    canvas.paste(img, (0, 28))
    ImageDraw.Draw(canvas).text((8, 7), text, fill=(235, 235, 235))
    return canvas


def sheet(panels: list, box: tuple, zoom: int, cols: int, path: Path) -> None:
    x0, y0, x1, y1 = box
    tiles = [label(Image.fromarray(a).crop(box).resize(((x1 - x0) * zoom, (y1 - y0) * zoom), Image.NEAREST), t)
             for t, a in panels]
    w, h = tiles[0].size
    rows = -(-len(tiles) // cols)
    canvas = Image.new("RGB", (cols * w + (cols - 1) * 6, rows * h + (rows - 1) * 6), (0, 0, 0))
    for i, t in enumerate(tiles):
        canvas.paste(t, ((i % cols) * (w + 6), (i // cols) * (h + 6)))
    canvas.save(path)
    print(f"sheet: {path.relative_to(ROOT)}")


def analyze() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    results = {}
    local_dir = ROOT / "context/archive/2026-09-28-cloud-model-comparison/references/s19-local"
    for pid in CROPS:
        lut = gamma_lut(pid)
        raw = {
            "decoded": load(PRIV / "s20/decoded" / f"{pid}.png", pid),
            "nlm k1.0": load(PRIV / "s20/nlm/k1.0" / f"{pid}.png", pid),
            "wavelet k1.5": load(PRIV / "s20/wavelet/k1.5" / f"{pid}.png", pid),
        }
        maxim = OUT / f"denoise-{pid}" / "output.png"
        if maxim.exists():
            raw["MAXIM denoise"] = load(maxim, pid, already_cropped=True)
        results[pid] = star_metrics(raw)
        shown = [("control-full (Local gamma, no denoise)", lut[raw["decoded"]])]
        if "MAXIM denoise" in raw:
            shown.append(("MAXIM denoise -> Local gamma", lut[raw["MAXIM denoise"]]))
        shown += [("NLM k1.0 -> Local gamma (S-20 1a)", lut[raw["nlm k1.0"]]),
                  ("wavelet k1.5 -> Local gamma (S-20 1b)", lut[raw["wavelet k1.5"]]),
                  ("real Local (S-19 reference)", load(local_dir / f"{pid}.jpg", pid))]
        for extra, title in (("lowlight", "MAXIM Low-light (LOL), raw"), ("retouch", "MAXIM Retouching (FiveK), raw")):
            p = OUT / f"{extra}-{pid}" / "output.png"
            if p.exists():
                shown.append((title, load(p, pid, already_cropped=True)))
        if pid == "S17-03":
            # S-20 1b's evidence box (x 2608, y 1024, 304x274) sits at crop x 368, y 448.
            sheet(shown, (320, 400, 704, 784), 2, 3, OUT / "sheet-S17-03-stars-2x.png")
        else:
            sheet(shown, (350, 40, 734, 424), 2, 3, OUT / "sheet-S17-04-flag-2x.png")
        sheet(shown, (0, 0, SIZE, SIZE), 1, 3, OUT / f"sheet-{pid}-full-1x.png")
    (OUT / "metrics.json").write_text(json.dumps(results, indent=1) + "\n")
    print(json.dumps(results, indent=1))
    print(f"ledger: committed ${committed_usd():.4f} of ${CAP_USD}")


def most_changed_window(a: np.ndarray, b: np.ndarray, win: int = 512) -> tuple:
    """The win x win window (stride win/2) where two images differ most in mean absolute value."""
    diff = np.abs(a.astype(np.int16) - b.astype(np.int16)).mean(axis=2)
    best, box = -1.0, (0, 0, win, win)
    for y in range(0, diff.shape[0] - win + 1, win // 2):
        for x in range(0, diff.shape[1] - win + 1, win // 2):
            v = float(diff[y:y + win, x:x + win].mean())
            if v > best:
                best, box = v, (x, y, x + win, y + win)
    return box


def analyze_full() -> None:
    """Full frames: the maxim-gamma arm, whole-frame metrics and two sheets per photo."""
    local_dir = ROOT / "context/archive/2026-09-28-cloud-model-comparison/references/s19-local"
    arms_dir = OUT / "arms" / "maxim-gamma"
    arms_dir.mkdir(parents=True, exist_ok=True)
    path = OUT / "metrics-full.json"
    results = json.loads(path.read_text()) if path.exists() else {}
    for pid in TUNING:
        out = OUT / f"full-{pid}" / "output.png"
        if not out.exists():
            continue
        dec = np.asarray(Image.open(decoded(pid)).convert("RGB"))
        mx = np.asarray(Image.open(out).convert("RGB"))
        if mx.shape != dec.shape:
            sys.exit(f"{pid}: MAXIM output {mx.shape} differs from decoded {dec.shape}")
        lut = gamma_lut(pid)
        mg = lut[mx]
        Image.fromarray(mg).save(arms_dir / f"{pid}.png")
        raw = {"decoded": dec,
               "nlm k1.0": np.asarray(Image.open(PRIV / "s20/nlm/k1.0" / f"{pid}.png").convert("RGB")),
               "wavelet k1.5": np.asarray(Image.open(PRIV / "s20/wavelet/k1.5" / f"{pid}.png").convert("RGB")),
               "MAXIM denoise": mx}
        results[pid] = star_metrics(raw)
        del raw
        ctl = lut[dec]
        shown = [("control-full (Local gamma, no denoise)", ctl), ("MAXIM denoise -> Local gamma", mg),
                 ("wavelet k1.5 -> Local gamma (S-20 1b)", lut[np.asarray(Image.open(PRIV / "s20/wavelet/k1.5" / f"{pid}.png").convert("RGB"))])]
        lp = local_dir / f"{pid}.jpg"
        if not lp.exists():  # S17-01's Local JPEG is not published; its private copy matches local-baselines.json
            lp = PRIV / "s19" / "local" / f"{pid}.jpg"
        if lp.exists():
            shown.append(("real Local (S-19 reference)", np.asarray(Image.open(lp).convert("RGB"))))
        box = most_changed_window(mg, ctl)
        results[pid]["most_changed_window"] = box
        sheet(shown, box, 2 if box[2] - box[0] <= 512 else 1, 2, OUT / f"full-sheet-{pid}-most-changed-2x.png")
        h, w = ctl.shape[:2]
        k = 4 if max(h, w) <= 6100 else 6
        small = [(t, np.asarray(Image.fromarray(a).resize((w // k, h // k), Image.LANCZOS))) for t, a in shown]
        sheet(small, (0, 0, w // k, h // k), 1, 2, OUT / f"full-sheet-{pid}-overview.png")
        if pid == "S17-03":
            sheet(shown, (2560, 976, 2944, 1360), 2, 2, OUT / "full-sheet-S17-03-stars-2x.png")
        path.write_text(json.dumps(results, indent=1) + "\n")
        print(f"{pid}: done")
    print(f"ledger: committed ${committed_usd():.4f} of ${CAP_USD}")


if __name__ == "__main__":
    if len(sys.argv) < 2 or sys.argv[1] not in ("run", "tiles", "analyze", "analyze-full"):
        sys.exit(__doc__)
    if sys.argv[1] == "run":
        args, max_s = sys.argv[2:], MAX_PROCESSING_S
        if "--max-s" in args:
            i = args.index("--max-s")
            max_s = int(args[i + 1])
            del args[i:i + 2]
        for c in args or [c for c in CALLS if not c.startswith("full-")]:
            run_call(c, max_s)
    elif sys.argv[1] == "tiles":
        args, max_s = sys.argv[2:], 150
        if "--max-s" in args:
            i = args.index("--max-s")
            max_s = int(args[i + 1])
            del args[i:i + 2]
        for pid in args or TUNING:
            run_tiles(pid, max_s)
    elif sys.argv[1] == "analyze":
        analyze()
    else:
        analyze_full()
