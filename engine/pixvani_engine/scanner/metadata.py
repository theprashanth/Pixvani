"""Stage 1–2: metadata extraction and thumbnail generation.

Source files are only ever opened for reading. Thumbnails are written to the cache path supplied by
the main process (inside Pixvani's app-data folder), via a temp file + atomic rename.
"""
from __future__ import annotations

import io
import os
from concurrent.futures import ThreadPoolExecutor
from typing import Any

from PIL import Image, ImageOps

from pixvani_engine import imageio_mac

# HEIC/HEIF go through macOS ImageIO (pillow-heif bundles the GPL x265 encoder; see AI_MODELS.md licence review).
HEIF = imageio_mac._load()
HEIF_EXT = imageio_mac.HEIF_EXT

try:
    import rawpy  # type: ignore

    RAW = True
except Exception:  # noqa: BLE001
    RAW = False

RAW_EXT = {".cr2", ".cr3", ".nef", ".arw", ".dng", ".raf", ".orf", ".rw2"}
Image.MAX_IMAGE_PIXELS = 400_000_000  # allow very large panoramas, still guard decompression bombs

EXIF_DATETIME_ORIGINAL = 36867
EXIF_IFD = 0x8769
EXIF_BODY_SERIAL = 0xA431  # tells two bodies of the same model apart (clock sync per camera)


def _exif_fields(img: Image.Image) -> dict[str, Any]:
    out: dict[str, Any] = {"capture_time": None, "camera_make": None, "camera_model": None, "orientation": None, "body_serial": None}
    try:
        exif = img.getexif()
    except Exception:  # noqa: BLE001
        return out
    if not exif:
        return out
    out["camera_make"] = _clean(exif.get(271))
    out["camera_model"] = _clean(exif.get(272))
    o = exif.get(274)
    out["orientation"] = int(o) if isinstance(o, int) else None
    dt = None
    try:
        ifd = exif.get_ifd(EXIF_IFD)
        dt = ifd.get(EXIF_DATETIME_ORIGINAL)
        out["body_serial"] = _clean(ifd.get(EXIF_BODY_SERIAL))
    except Exception:  # noqa: BLE001
        pass
    dt = dt or exif.get(306)
    out["capture_time"] = _iso(dt)
    return out


def _clean(v: Any) -> str | None:
    if v is None:
        return None
    s = str(v).replace("\x00", "").strip()
    return s[:120] or None


def _iso(v: Any) -> str | None:
    """EXIF 'YYYY:MM:DD HH:MM:SS' → 'YYYY-MM-DDTHH:MM:SS' (camera local time, no timezone)."""
    if not isinstance(v, str) or len(v) < 19:
        return None
    s = v.strip().replace("\x00", "")
    if s.startswith("0000"):
        return None
    try:
        return f"{s[0:4]}-{s[5:7]}-{s[8:10]}T{s[11:19]}"
    except Exception:  # noqa: BLE001
        return None


def _open_raw_preview(path: str) -> tuple[Image.Image, tuple[int, int] | None]:
    """Uses the embedded JPEG preview (fast); falls back to a half-size demosaic."""
    with rawpy.imread(path) as raw:
        full = (raw.sizes.width, raw.sizes.height)
        if raw.sizes.flip in (5, 6):
            full = (full[1], full[0])
        try:
            thumb = raw.extract_thumb()
            if thumb.format == rawpy.ThumbFormat.JPEG:
                return Image.open(io.BytesIO(thumb.data)), full
            return Image.fromarray(thumb.data), full
        except Exception:  # noqa: BLE001
            rgb = raw.postprocess(half_size=True, use_camera_wb=True)
            return Image.fromarray(rgb), full


def render_raw(path: str, out: str, quality: int = 90) -> dict[str, Any]:
    """A RAW file developed at full resolution (camera white balance, upright) as a JPEG at `out`, for zooming in the
    viewer. The source is only read; `out` must be inside the app's data folder (the caller checks). ~0.6 s for 24 MP."""
    try:
        with rawpy.imread(path) as raw:
            rgb = raw.postprocess(use_camera_wb=True, output_bps=8)
        os.makedirs(os.path.dirname(out), exist_ok=True)
        tmp = out + ".part"
        Image.fromarray(rgb).save(tmp, "JPEG", quality=quality)
        os.replace(tmp, out)
        return {"ok": True, "width": int(rgb.shape[1]), "height": int(rgb.shape[0])}
    except FileNotFoundError as exc:
        return {"ok": False, "error": f"file not found: {exc.filename}", "missing": True}
    except Exception as exc:  # noqa: BLE001
        return {"ok": False, "error": (str(exc) or exc.__class__.__name__)[:300]}


def process_one(item: dict[str, Any], thumb_size: int) -> dict[str, Any]:
    path, thumb_path = item["path"], item["thumb_path"]
    ext = os.path.splitext(path)[1].lower()
    res: dict[str, Any] = {"id": item["id"], "ok": False}
    try:
        st = os.stat(path)
        res["size_bytes"] = st.st_size
        res["mtime_ms"] = int(st.st_mtime * 1000)
        full_size: tuple[int, int] | None = None
        if ext in HEIF_EXT:
            if not HEIF:
                return {**res, "error": "HEIC/HEIF decoding needs macOS", "unsupported": True}
            # ImageIO returns the photo already turned upright and downscaled; EXIF fields come from its properties.
            img, hm = imageio_mac.decode(path, thumb_size)
            with img:
                o = hm["orientation"]
                pw, ph = hm["pixel_size"]
                full_size = (ph, pw) if o in (5, 6, 7, 8) else (pw, ph)
                meta = {"capture_time": _iso(hm["capture_time"]), "camera_make": _clean(hm["camera_make"]),
                        "camera_model": _clean(hm["camera_model"]), "orientation": o}
                os.makedirs(os.path.dirname(thumb_path), exist_ok=True)
                tmp = thumb_path + ".tmp"
                img.save(tmp, "JPEG", quality=82, optimize=True)
                os.replace(tmp, thumb_path)
                res.update(meta)
                res.update({"ok": True, "width": full_size[0], "height": full_size[1], "thumb_w": img.size[0], "thumb_h": img.size[1]})
                return res
        if ext in RAW_EXT:
            if not RAW:
                return {**res, "error": "RAW decoder not installed", "unsupported": True}
            img, full_size = _open_raw_preview(path)
        else:
            img = Image.open(path)
        with img:
            meta = _exif_fields(img)
            if ext in RAW_EXT and meta["capture_time"] is None:
                # Some RAW previews lack EXIF; Pillow can still read TIFF-based RAW headers.
                try:
                    with Image.open(path) as hdr:
                        meta = {k: v or meta[k] for k, v in _exif_fields(hdr).items()}
                except Exception:  # noqa: BLE001
                    pass
            if full_size is None:
                w, h = img.size
                full_size = (h, w) if meta["orientation"] in (5, 6, 7, 8) else (w, h)
            if img.format == "JPEG":
                img.draft("RGB", (thumb_size * 2, thumb_size * 2))  # fast DCT downscale; never loads full res
            img = ImageOps.exif_transpose(img) if ext not in RAW_EXT else img
            img.thumbnail((thumb_size, thumb_size), Image.Resampling.LANCZOS)
            if img.mode not in ("RGB", "L"):
                img = img.convert("RGB")
            os.makedirs(os.path.dirname(thumb_path), exist_ok=True)
            tmp = thumb_path + ".tmp"
            img.save(tmp, "JPEG", quality=82, optimize=True)
            os.replace(tmp, thumb_path)
            res.update(meta)
            res.update({"ok": True, "width": full_size[0], "height": full_size[1], "thumb_w": img.size[0], "thumb_h": img.size[1]})
            return res
    except FileNotFoundError:
        return {**res, "error": "file not found", "missing": True}
    except PermissionError:
        return {**res, "error": "permission denied"}
    except Image.DecompressionBombError:
        return {**res, "error": "image too large to decode safely"}
    except Exception as exc:  # noqa: BLE001 - corrupted/unsupported files are reported, not fatal
        msg = str(exc) or exc.__class__.__name__
        unsupported = "cannot identify image file" in msg
        return {**res, "error": msg[:300], "unsupported": unsupported}


_pool: ThreadPoolExecutor | None = None


def process_batch(items: list[dict[str, Any]], thumb_size: int = 512, workers: int = 4) -> list[dict[str, Any]]:
    global _pool
    if _pool is None or _pool._max_workers != workers:  # noqa: SLF001
        _pool = ThreadPoolExecutor(max_workers=max(1, min(workers, 12)))
    return list(_pool.map(lambda it: process_one(it, thumb_size), items))
