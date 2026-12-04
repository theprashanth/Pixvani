"""Phase 5 quality metrics: measured, explainable numbers per photo and per face.

Nothing here decides; it measures. Scoring and weights live in the desktop app.
Faces come from the Phase 4 results (normalised boxes), so detection is not repeated.
"""
from __future__ import annotations

import threading
from concurrent.futures import ThreadPoolExecutor
from typing import Any

import cv2
import numpy as np

from pixvani_engine import models as _models
from pixvani_engine.faces.analyze import load_oriented

LANDMARKER_ID = "mediapipe-face-landmarker"
CROP_SCALE = 1.6
CROP_SIDE = 256
# Eyes of faces smaller than this (short side, px in the analysis image) are re-read from the full-resolution
# original. In wide group shots faces are ~20 px in the 1600 px copy and MediaPipe reads open, smiling eyes as
# closed there; the same faces are ~80 px in the original and read correctly (checked by eye on real crowds).
FULLRES_BELOW_PX = 64
FULLRES_MIN_GAIN = 1.5
_local = threading.local()


class ModelsMissing(RuntimeError):
    pass


def _landmarker() -> Any:
    lm = getattr(_local, "lm", None)
    if lm is None:
        path = _models.model_path(LANDMARKER_ID)
        if path is None:
            raise ModelsMissing("Eye-state model not installed — install AI models in Settings")
        from mediapipe.tasks.python import BaseOptions, vision

        lm = vision.FaceLandmarker.create_from_options(vision.FaceLandmarkerOptions(
            base_options=BaseOptions(model_asset_path=str(path)), output_face_blendshapes=True, num_faces=1))
        _local.lm = lm
    return lm


def _lap_var(gray: np.ndarray) -> float:
    return float(cv2.Laplacian(gray, cv2.CV_64F).var())


def _noise_sigma(gray: np.ndarray) -> float:
    """Immerkær's fast noise estimate (sigma in 8-bit levels), on a 1000 px copy."""
    g = gray.astype(np.float64)
    k = np.array([[1, -2, 1], [-2, 4, -2], [1, -2, 1]], np.float64)
    h, w = g.shape
    conv = np.abs(cv2.filter2D(g, -1, k))[1:-1, 1:-1]
    return float(np.sqrt(np.pi / 2) * conv.sum() / (6 * (w - 2) * (h - 2)))


def global_metrics(im: np.ndarray) -> dict[str, float]:
    gray = cv2.cvtColor(im, cv2.COLOR_BGR2GRAY)
    small = cv2.resize(gray, (1000, max(1, round(1000 * gray.shape[0] / gray.shape[1]))), interpolation=cv2.INTER_AREA) if gray.shape[1] > 1000 else gray
    # Sharpness of the sharpest regions: a soft background (bokeh) must not penalise a sharp subject.
    h, w = small.shape
    tiles = [_lap_var(small[y:y + h // 6, x:x + w // 6]) for y in range(0, h - h // 6 + 1, h // 6) for x in range(0, w - w // 6 + 1, w // 6)]
    tiles.sort(reverse=True)
    top = tiles[: max(1, len(tiles) // 10)]
    return {
        "sharpness": round(float(np.mean(top)), 2),
        "sharpness_global": round(_lap_var(small), 2),
        "brightness": round(float(small.mean()) / 255, 4),
        "clipped_highlights": round(float((small >= 250).mean()), 4),
        "crushed_shadows": round(float((small <= 5).mean()), 4),
        "noise": round(_noise_sigma(small), 3),
    }


def face_px(im: np.ndarray, bbox: list[float]) -> float:
    """Short side of the face box in pixels of this image."""
    H, W = im.shape[:2]
    return min(bbox[2] * W, bbox[3] * H)


def face_metrics(im: np.ndarray, bbox: list[float], eye_im: np.ndarray | None = None) -> dict[str, Any]:
    """Sharpness/exposure from `im`; eyes from `eye_im` when given (a larger copy of the same photo)."""
    H, W = im.shape[:2]
    x, y, w, h = bbox
    cx, cy, s = (x + w / 2) * W, (y + h / 2) * H, max(w * W, h * H)
    out: dict[str, Any] = {}
    # Inner face box (no hair/background) for sharpness and exposure, normalised to 128 px.
    ix0, iy0 = int(max(0, cx - s * 0.35)), int(max(0, cy - s * 0.35))
    ix1, iy1 = int(min(W, cx + s * 0.35)), int(min(H, cy + s * 0.35))
    inner = im[iy0:iy1, ix0:ix1]
    if inner.size:
        g = cv2.cvtColor(cv2.resize(inner, (128, 128), interpolation=cv2.INTER_AREA), cv2.COLOR_BGR2GRAY)
        out["sharpness"] = round(_lap_var(g), 2)
        out["brightness"] = round(float(g.mean()) / 255, 4)
        out["clipped"] = round(float((g >= 250).mean()), 4)
    out.update(eye_metrics(im if eye_im is None else eye_im, bbox))
    return out


def eye_metrics(im: np.ndarray, bbox: list[float]) -> dict[str, Any]:
    H, W = im.shape[:2]
    x, y, w, h = bbox
    cx, cy, s = (x + w / 2) * W, (y + h / 2) * H, max(w * W, h * H)
    out: dict[str, Any] = {"eye_px": round(face_px(im, bbox), 1)}
    c = s * CROP_SCALE
    x0, y0, x1, y1 = int(max(0, cx - c / 2)), int(max(0, cy - c / 2)), int(min(W, cx + c / 2)), int(min(H, cy + c / 2))
    crop = im[y0:y1, x0:x1]
    out["eyes_found"] = False
    if crop.size:
        import mediapipe as mp

        up = cv2.resize(crop, (CROP_SIDE, CROP_SIDE), interpolation=cv2.INTER_CUBIC)
        r = _landmarker().detect(mp.Image(image_format=mp.ImageFormat.SRGB, data=np.ascontiguousarray(cv2.cvtColor(up, cv2.COLOR_BGR2RGB))))
        if r.face_blendshapes:
            d = {b.category_name: b.score for b in r.face_blendshapes[0]}
            out.update({
                "eyes_found": True,
                "blink_left": round(d["eyeBlinkLeft"], 4), "blink_right": round(d["eyeBlinkRight"], 4),
                "look_down": round((d["eyeLookDownLeft"] + d["eyeLookDownRight"]) / 2, 4),
                "smile": round((d["mouthSmileLeft"] + d["mouthSmileRight"]) / 2, 4),
            })
    return out


def analyze_one(item: dict[str, Any]) -> dict[str, Any]:
    out: dict[str, Any] = {"id": item["id"], "ok": False}
    try:
        im = load_oriented(item["path"])
        faces_in = item.get("faces", [])
        full = None
        if any(face_px(im, f["bbox"]) < FULLRES_BELOW_PX for f in faces_in):
            full = load_oriented(item["path"], max_side=1_000_000)  # no resize: decode only
            if max(full.shape[:2]) < FULLRES_MIN_GAIN * max(im.shape[:2]):
                full = None
        faces = [{"id": f["id"], **face_metrics(im, f["bbox"], full if full is not None and face_px(im, f["bbox"]) < FULLRES_BELOW_PX else None)} for f in faces_in]
        out.update({"ok": True, **global_metrics(im), "faces": faces})
    except ModelsMissing as exc:
        out["error"] = str(exc)
        out["models_missing"] = True
    except FileNotFoundError as exc:
        out["error"] = f"file not found: {exc.filename}"
        out["missing"] = True
    except Exception as exc:  # noqa: BLE001
        out["error"] = (str(exc) or exc.__class__.__name__)[:300]
    return out


_pool: ThreadPoolExecutor | None = None


def analyze_batch(items: list[dict[str, Any]], workers: int = 3) -> list[dict[str, Any]]:
    global _pool
    workers = max(1, min(workers, 6))
    if _pool is None or _pool._max_workers != workers:  # noqa: SLF001
        _pool = ThreadPoolExecutor(max_workers=workers)
    cv2.setNumThreads(2)
    return list(_pool.map(analyze_one, items))
