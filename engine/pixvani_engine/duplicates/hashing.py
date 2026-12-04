"""Stage 3–4 inputs: cryptographic and perceptual fingerprints.

- sha256: byte-identical detection (only requested for files whose size collides with another file).
- phash (DCT, 64-bit) and dhash (gradient, 64-bit): robust to re-encoding, resizing, mild edits.
- pixel signature: 16×16 grayscale of the oriented thumbnail, for confirming visually identical images.
Perceptual values are computed from Pixvani's cached, orientation-corrected thumbnail.
"""
from __future__ import annotations

import base64
import hashlib
from concurrent.futures import ThreadPoolExecutor
from typing import Any

import cv2
import numpy as np
from PIL import Image

CHUNK = 1 << 20


def sha256_file(path: str) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:  # read-only
        while True:
            b = f.read(CHUNK)
            if not b:
                break
            h.update(b)
    return h.hexdigest()


def _bits_to_hex(bits: np.ndarray) -> str:
    v = 0
    for b in bits.flatten():
        v = (v << 1) | int(bool(b))
    return f"{v:016x}"


def perceptual(gray: np.ndarray) -> tuple[str, str, bytes]:
    """gray: 2-D uint8 array. Returns (phash_hex, dhash_hex, 16x16 signature)."""
    small = cv2.resize(gray, (32, 32), interpolation=cv2.INTER_AREA).astype(np.float32)
    dct = cv2.dct(small)[:8, :8]
    med = np.median(dct.flatten()[1:])
    phash = _bits_to_hex(dct > med)
    d = cv2.resize(gray, (9, 8), interpolation=cv2.INTER_AREA).astype(np.int16)
    dhash = _bits_to_hex(d[:, 1:] > d[:, :-1])
    sig = cv2.resize(gray, (16, 16), interpolation=cv2.INTER_AREA).astype(np.uint8).tobytes()
    return phash, dhash, sig


def hash_one(item: dict[str, Any]) -> dict[str, Any]:
    out: dict[str, Any] = {"id": item["id"], "ok": False}
    try:
        if item.get("want_sha"):
            out["sha256"] = sha256_file(item["path"])
        with Image.open(item["thumb_path"]) as im:
            gray = np.asarray(im.convert("L"))
        p, d, s = perceptual(gray)
        out.update({"ok": True, "phash": p, "dhash": d, "sig": base64.b64encode(s).decode()})
    except FileNotFoundError as exc:
        out["error"] = f"file not found: {exc.filename}"
        out["missing"] = True
    except Exception as exc:  # noqa: BLE001
        out["error"] = (str(exc) or exc.__class__.__name__)[:300]
    return out


_pool: ThreadPoolExecutor | None = None


def hash_batch(items: list[dict[str, Any]], workers: int = 4) -> list[dict[str, Any]]:
    global _pool
    if _pool is None or _pool._max_workers != workers:  # noqa: SLF001
        _pool = ThreadPoolExecutor(max_workers=max(1, min(workers, 12)))
    return list(_pool.map(hash_one, items))
