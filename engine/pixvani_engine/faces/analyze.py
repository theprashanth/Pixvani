"""Phase 4: face detection (YuNet), face embeddings (SFace) and image embeddings (DINOv2 ViT-S/14).

Each photo is decoded once from the original file (read-only), orientation-corrected and scaled to
ANALYSIS_SIDE on its long side. Detection runs on the whole image (score >= 0.6) plus a 2x-upscaled
2x2 tiled pass (score >= 0.8) so small faces in group photos are found; results are merged by NMS.
Measured on the M4 (AI_MODELS.md): ~0.35 s/photo for detection on CPU.

Models are loaded once per worker thread (OpenCV's YuNet/SFace objects are not thread-safe);
the ONNX Runtime session for DINOv2 is shared.
"""
from __future__ import annotations

import base64
import math
import os
import threading
from concurrent.futures import ThreadPoolExecutor
from typing import Any

import cv2
import numpy as np
from PIL import Image, ImageOps

from pixvani_engine import imageio_mac, models
from pixvani_engine.scanner.metadata import RAW_EXT, _open_raw_preview

ANALYSIS_SIDE = 1600
FULL_THRESHOLD = 0.6
TILE_THRESHOLD = 0.8
MIN_FACE_PX = 12
REF_SECOND_FACE = 0.7  # reference photos: refuse when a second face is at least this size relative to the largest
REF_GROUP_MIN_PX = 40  # group reference photos (family): a face is used when its short side is at least this many px ...
REF_GROUP_REL = 0.4  # ... and at least this size relative to the largest face (skips blurred faces in the background)

ARC_MIN_PX = 30  # faces smaller than this get no ArcFace embedding (too small to recognise reliably)
# ArcFace's 5-point template for a 112 px crop (InsightFace face_align.arcface_dst).
ARC_DST = np.array([[38.2946, 51.6963], [73.5318, 51.5014], [56.0252, 71.7366], [41.5493, 92.3655], [70.7299, 92.2041]], dtype=np.float64)

_local = threading.local()
_dino_lock = threading.Lock()
_dino: Any = None
_arc_lock = threading.Lock()
_arc: Any = None


class ModelsMissing(RuntimeError):
    pass


def _paths() -> tuple[str, str, str]:
    p = [models.model_path(m) for m in ("yunet-face-detector", "sface-face-embedding", "dinov2-small")]
    if not all(p):
        raise ModelsMissing("required AI models are not installed")
    return p[0], p[1], p[2]  # type: ignore[return-value]


def _thread_models() -> tuple[Any, Any]:
    if getattr(_local, "det", None) is None:
        det_p, rec_p, _ = _paths()
        _local.det = cv2.FaceDetectorYN.create(det_p, "", (320, 320), FULL_THRESHOLD, 0.3, 5000)
        _local.rec = cv2.FaceRecognizerSF.create(rec_p, "")
    return _local.det, _local.rec


def _dino_session() -> Any:
    global _dino
    with _dino_lock:
        if _dino is None:
            import onnxruntime as ort  # type: ignore

            opts = ort.SessionOptions()
            opts.intra_op_num_threads = 2
            _dino = ort.InferenceSession(_paths()[2], sess_options=opts, providers=["CPUExecutionProvider"])
    return _dino


def _arc_session() -> Any:
    """ArcFace R50 (person recognition), optional: None when the model is not installed."""
    global _arc
    with _arc_lock:
        if _arc is None:
            p = models.model_path("arcface-r50")
            if not p:
                return None
            import onnxruntime as ort  # type: ignore

            opts = ort.SessionOptions()
            opts.intra_op_num_threads = 2
            _arc = ort.InferenceSession(p, sess_options=opts, providers=["CPUExecutionProvider"])
    return _arc


def _similarity(src: np.ndarray, dst: np.ndarray) -> np.ndarray:
    """Least-squares similarity transform (Umeyama) mapping src points onto dst, as a 2x3 matrix."""
    mu_s, mu_d = src.mean(0), dst.mean(0)
    s, d = src - mu_s, dst - mu_d
    U, S, Vt = np.linalg.svd(d.T @ s / len(src))
    D = np.diag([1.0, 1.0 if np.linalg.det(U) * np.linalg.det(Vt) >= 0 else -1.0])
    R = U @ D @ Vt
    scale = float(np.trace(np.diag(S) @ D) / s.var(0).sum())
    return np.hstack([scale * R, (mu_d - scale * R @ mu_s)[:, None]])


def arc_embeddings(im: np.ndarray, landmarks_px: list[np.ndarray]) -> list[np.ndarray] | None:
    """ArcFace embeddings (512-D, L2-normalised) of faces given by their 5 landmarks in `im` pixels; None without the model."""
    sess = _arc_session()
    if sess is None:
        return None
    if not landmarks_px:
        return []
    crops = [cv2.warpAffine(im, _similarity(np.asarray(k, np.float64).reshape(5, 2), ARC_DST), (112, 112), borderValue=0.0) for k in landmarks_px]
    x = ((np.stack(crops)[:, :, :, ::-1].astype(np.float32) - 127.5) / 127.5).transpose(0, 3, 1, 2)
    feats = sess.run(None, {sess.get_inputs()[0].name: np.ascontiguousarray(x)})[0]
    return [f / (np.linalg.norm(f) + 1e-9) for f in feats]


def load_oriented(path: str, max_side: int = ANALYSIS_SIDE) -> np.ndarray:
    """Read-only decode → orientation-corrected BGR array, long side ≤ max_side."""
    ext = os.path.splitext(path)[1].lower()
    if ext in imageio_mac.HEIF_EXT:  # macOS ImageIO: already upright and downscaled
        rgb = np.asarray(imageio_mac.decode(path, None if max_side >= 1_000_000 else max_side)[0])
        return cv2.cvtColor(rgb, cv2.COLOR_RGB2BGR)
    if ext in RAW_EXT:
        img, _ = _open_raw_preview(path)
    else:
        img = Image.open(path)
    with img:
        if img.format == "JPEG":
            img.draft("RGB", (max_side, max_side))
        if ext not in RAW_EXT:
            img = ImageOps.exif_transpose(img)
        img.thumbnail((max_side, max_side), Image.Resampling.LANCZOS)
        rgb = np.asarray(img.convert("RGB"))
    return cv2.cvtColor(rgb, cv2.COLOR_RGB2BGR)


def _iou(a: np.ndarray, b: np.ndarray) -> float:
    iw = max(0.0, min(a[0] + a[2], b[0] + b[2]) - max(a[0], b[0]))
    ih = max(0.0, min(a[1] + a[3], b[1] + b[3]) - max(a[1], b[1]))
    inter = iw * ih
    return float(inter / (a[2] * a[3] + b[2] * b[3] - inter + 1e-9))


def nms(rows: list[np.ndarray], thr: float = 0.4) -> list[np.ndarray]:
    keep: list[np.ndarray] = []
    for r in sorted(rows, key=lambda r: -float(r[14])):
        if all(_iou(r, k) < thr for k in keep):
            keep.append(r)
    return keep


def detect(det: Any, im: np.ndarray) -> list[np.ndarray]:
    """YuNet rows: x, y, w, h, 5 landmarks (x, y), score — in `im` pixel coordinates."""
    def run(x: np.ndarray, thr: float) -> list[np.ndarray]:
        det.setInputSize((x.shape[1], x.shape[0]))
        det.setScoreThreshold(thr)
        _, f = det.detect(x)
        return [] if f is None else [r.astype(np.float32) for r in f]

    rows = run(im, FULL_THRESHOLD)
    up = cv2.resize(im, None, fx=2, fy=2, interpolation=cv2.INTER_LINEAR)
    H, W = up.shape[:2]
    th, tw = H // 2 + H // 8, W // 2 + W // 8
    for y in (0, H - th):
        for x in (0, W - tw):
            for r in run(up[y:y + th, x:x + tw], TILE_THRESHOLD):
                r = r.copy()
                r[[0, 4, 6, 8, 10, 12]] += x
                r[[1, 5, 7, 9, 11, 13]] += y
                r[:14] /= 2
                rows.append(r)
    return [r for r in nms(rows) if min(r[2], r[3]) >= MIN_FACE_PX]


def _pose(r: np.ndarray) -> tuple[float, float]:
    """Roll (degrees, eye line) and a rough yaw proxy (-1..1, nose offset between the eyes)."""
    re, le, nose = r[4:6], r[6:8], r[8:10]
    roll = math.degrees(math.atan2(le[1] - re[1], le[0] - re[0]))
    span = le[0] - re[0]
    yaw = float(np.clip(((nose[0] - re[0]) / span - 0.5) * 2, -1, 1)) if abs(span) > 1e-3 else 0.0
    return round(roll, 1), round(yaw, 2)


def image_embedding(im: np.ndarray) -> np.ndarray:
    s = _dino_session()
    x = cv2.resize(cv2.cvtColor(im, cv2.COLOR_BGR2RGB), (224, 224), interpolation=cv2.INTER_AREA).astype(np.float32) / 255
    x = ((x - (0.485, 0.456, 0.406)) / (0.229, 0.224, 0.225)).transpose(2, 0, 1)[None].astype(np.float32)
    cls = s.run(None, {s.get_inputs()[0].name: x})[0][0, 0]
    return cls / (np.linalg.norm(cls) + 1e-9)


def b64(v: np.ndarray) -> str:
    return base64.b64encode(np.asarray(v, dtype="<f4").tobytes()).decode()


def analyze_one(item: dict[str, Any]) -> dict[str, Any]:
    out: dict[str, Any] = {"id": item["id"], "ok": False}
    try:
        det, rec = _thread_models()
        im = load_oriented(item["path"])
        h, w = im.shape[:2]
        faces = []
        rows = detect(det, im)
        big = [i for i, r in enumerate(rows) if min(r[2], r[3]) >= ARC_MIN_PX]
        arc = arc_embeddings(im, [rows[i][4:14] for i in big])
        arc_of = dict(zip(big, arc)) if arc is not None else {}
        for i, r in enumerate(rows):
            feat = rec.feature(rec.alignCrop(im, r)).ravel()
            feat = feat / (np.linalg.norm(feat) + 1e-9)
            roll, yaw = _pose(r)
            faces.append({
                "bbox": [round(float(r[0]) / w, 5), round(float(r[1]) / h, 5), round(float(r[2]) / w, 5), round(float(r[3]) / h, 5)],
                "landmarks": [round(float(v) / (w if i % 2 == 0 else h), 5) for i, v in enumerate(r[4:14])],
                "score": round(float(r[14]), 4),
                "size_px": round(float(min(r[2], r[3])), 1),
                "roll": roll, "yaw": yaw,
                "embedding": b64(feat),
                **({"arc": b64(arc_of[i])} if i in arc_of else {}),
            })
        out.update({"ok": True, "width": w, "height": h, "faces": faces, "image_embedding": b64(image_embedding(im))})
    except ModelsMissing as exc:
        out["error"] = str(exc)
        out["models_missing"] = True
    except FileNotFoundError as exc:
        out["error"] = f"file not found: {exc.filename}"
        out["missing"] = True
    except Exception as exc:  # noqa: BLE001
        out["error"] = (str(exc) or exc.__class__.__name__)[:300]
    return out


def identify_one(item: dict[str, Any]) -> dict[str, Any]:
    """ArcFace embeddings for faces already found (photos analysed before the model was installed), from their stored
    landmarks (normalised to the oriented image). Reads the original only."""
    out: dict[str, Any] = {"id": item["id"], "ok": False}
    try:
        if _arc_session() is None:
            raise ModelsMissing("the person-recognition model is not installed")
        im = load_oriented(item["path"])
        h, w = im.shape[:2]
        faces = item.get("faces", [])
        lms = [np.array([v * (w if j % 2 == 0 else h) for j, v in enumerate(f["landmarks"])], np.float32) for f in faces]
        embs = arc_embeddings(im, lms) or []
        out.update({"ok": True, "faces": [{"id": f["id"], "arc": b64(e)} for f, e in zip(faces, embs)]})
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


def identify_batch(items: list[dict[str, Any]], workers: int = 3) -> list[dict[str, Any]]:
    global _pool
    workers = max(1, min(workers, 6))
    if _pool is None or _pool._max_workers != workers:  # noqa: SLF001
        _pool = ThreadPoolExecutor(max_workers=workers)
    cv2.setNumThreads(2)
    return list(_pool.map(identify_one, items))


def _ref_crop(im: np.ndarray, r: np.ndarray, crop_out: str, crop_side: int) -> None:
    H, W = im.shape[:2]
    cx, cy, s = float(r[0] + r[2] / 2), float(r[1] + r[3] / 2), float(max(r[2], r[3])) * 1.6
    x0, y0, x1, y1 = int(max(0, cx - s / 2)), int(max(0, cy - s / 2)), int(min(W, cx + s / 2)), int(min(H, cy + s / 2))
    crop = cv2.resize(im[y0:y1, x0:x1], (crop_side, crop_side), interpolation=cv2.INTER_AREA)
    os.makedirs(os.path.dirname(crop_out), exist_ok=True)
    cv2.imwrite(crop_out, crop, [cv2.IMWRITE_JPEG_QUALITY, 88])


def _ref_embedding(rec: Any, im: np.ndarray, r: np.ndarray) -> str:
    feat = rec.feature(rec.alignCrop(im, r)).ravel()
    return b64(feat / (np.linalg.norm(feat) + 1e-9))


def group_crop_path(crop_out: str, k: int) -> str:
    """Crop path of face k of a group reference photo: <crop_out without .jpg>-<k>.jpg."""
    root, ext = os.path.splitext(crop_out)
    return f"{root}-{k}{ext or '.jpg'}"


def reference_face(path: str, crop_out: str, crop_side: int = 256, all_faces: bool = False) -> dict[str, Any]:
    """A user-supplied reference photo of one person (bride, groom, family): the largest face's SFace embedding.

    With all_faces (a family group photo), every clear face instead: each face whose short side is at least
    REF_GROUP_MIN_PX and REF_GROUP_REL of the largest, largest first, as out["faces_out"] = [{embedding, crop}], crops
    written to group_crop_path(crop_out, k).

    The source is only read. Square face crops (JPEG, crop_side px) are written for display; crop_out must be inside
    the app's data folder (checked by the caller).
    """
    out: dict[str, Any] = {"ok": False}
    try:
        det, rec = _thread_models()
        im = load_oriented(path)
        faces = detect(det, im)
        if not faces:
            out["error"] = "No face found in this photo. Choose a photo where the face is clear and facing the camera."
            out["no_face"] = True
            return out
        faces.sort(key=lambda f: -float(f[2] * f[3]))
        r = faces[0]
        side = lambda f: float(min(f[2], f[3]))  # noqa: E731
        if all_faces:
            keep = [f for f in faces if side(f) >= REF_GROUP_MIN_PX and side(f) >= REF_GROUP_REL * side(r)]
            if not keep:
                out["error"] = "The faces in this photo are too small. Choose a photo where the faces are large and clear."
                out["no_face"] = True
                return out
            got = []
            for k, f in enumerate(keep):
                crop = group_crop_path(crop_out, k)
                _ref_crop(im, f, crop, crop_side)
                got.append({"embedding": _ref_embedding(rec, im, f), "crop": os.path.basename(crop), "size_px": round(side(f), 1)})
            out.update({"ok": True, "faces_out": got, "faces": len(faces)})
            return out
        # Another face nearly as large: we cannot tell which person the user means, so ask for a clearer photo.
        if len(faces) > 1 and side(faces[1]) >= REF_SECOND_FACE * side(r):
            out["error"] = "This photo shows more than one person clearly. Choose a photo where only this person's face is large and clear."
            out["ambiguous"] = True
            return out
        _ref_crop(im, r, crop_out, crop_side)
        out.update({"ok": True, "embedding": _ref_embedding(rec, im, r), "faces": len(faces), "size_px": round(side(r), 1), "score": round(float(r[14]), 4)})
    except ModelsMissing as exc:
        out["error"] = str(exc)
        out["models_missing"] = True
    except FileNotFoundError as exc:
        out["error"] = f"file not found: {exc.filename}"
        out["missing"] = True
    except Exception as exc:  # noqa: BLE001
        out["error"] = (str(exc) or exc.__class__.__name__)[:300]
    return out
