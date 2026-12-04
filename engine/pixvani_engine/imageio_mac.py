"""HEIC / HEIF decoding through macOS ImageIO (Phase 10 licence review).

pillow-heif links libheif to libx265 (GPL-2.0), which a closed commercial app cannot ship, so HEIC/HEIF is decoded
by the operating system instead: ImageIO via ctypes, no compiled helper and no extra package. Files are only read.

decode(path, max_side) → (RGB PIL image with EXIF orientation already applied and long side ≤ max_side, meta), where
meta has capture_time ('YYYY:MM:DD HH:MM:SS' as in EXIF), camera_make, camera_model, orientation and the stored
pixel size. Not available on other platforms (AVAILABLE is False there).
"""
from __future__ import annotations

import ctypes
import ctypes.util
import os
import sys
import threading
from typing import Any

from PIL import Image

HEIF_EXT = {".heic", ".heif", ".hif"}

AVAILABLE = False
_lock = threading.Lock()
_libs: dict[str, Any] = {}


class _CGRect(ctypes.Structure):
    _fields_ = [("x", ctypes.c_double), ("y", ctypes.c_double), ("w", ctypes.c_double), ("h", ctypes.c_double)]


def _load() -> bool:
    global AVAILABLE
    if _libs:
        return AVAILABLE
    with _lock:
        if _libs:
            return AVAILABLE
        try:
            if sys.platform != "darwin":
                raise OSError("not macOS")
            cf = ctypes.CDLL(ctypes.util.find_library("CoreFoundation"))
            io = ctypes.CDLL(ctypes.util.find_library("ImageIO"))
            cg = ctypes.CDLL(ctypes.util.find_library("CoreGraphics"))
            vp, sz = ctypes.c_void_p, ctypes.c_size_t
            for f, res, args in [
                (cf.CFURLCreateFromFileSystemRepresentation, vp, [vp, ctypes.c_char_p, ctypes.c_long, ctypes.c_bool]),
                (cf.CFStringCreateWithCString, vp, [vp, ctypes.c_char_p, ctypes.c_uint32]),
                (cf.CFStringGetCString, ctypes.c_bool, [vp, ctypes.c_char_p, ctypes.c_long, ctypes.c_uint32]),
                (cf.CFNumberCreate, vp, [vp, ctypes.c_long, vp]),
                (cf.CFNumberGetValue, ctypes.c_bool, [vp, ctypes.c_long, vp]),
                (cf.CFDictionaryCreate, vp, [vp, vp, vp, ctypes.c_long, vp, vp]),
                (cf.CFDictionaryGetValue, vp, [vp, vp]),
                (cf.CFGetTypeID, ctypes.c_ulong, [vp]),
                (cf.CFStringGetTypeID, ctypes.c_ulong, []),
                (cf.CFNumberGetTypeID, ctypes.c_ulong, []),
                (cf.CFRelease, None, [vp]),
                (io.CGImageSourceCreateWithURL, vp, [vp, vp]),
                (io.CGImageSourceCopyPropertiesAtIndex, vp, [vp, sz, vp]),
                (io.CGImageSourceCreateThumbnailAtIndex, vp, [vp, sz, vp]),
                (cg.CGImageGetWidth, sz, [vp]),
                (cg.CGImageGetHeight, sz, [vp]),
                (cg.CGColorSpaceCreateWithName, vp, [vp]),
                (cg.CGBitmapContextCreate, vp, [vp, sz, sz, sz, sz, vp, ctypes.c_uint32]),
                (cg.CGContextDrawImage, None, [vp, _CGRect, vp]),
                (cg.CGContextRelease, None, [vp]),
                (cg.CGImageRelease, None, [vp]),
                (cg.CGColorSpaceRelease, None, [vp]),
            ]:
                f.restype, f.argtypes = res, args
            _libs.update(cf=cf, io=io, cg=cg, srgb=ctypes.c_void_p.in_dll(cg, "kCGColorSpaceSRGB"),
                         cfTrue=ctypes.c_void_p.in_dll(cf, "kCFBooleanTrue"),
                         keyCb=ctypes.addressof(ctypes.c_char.in_dll(cf, "kCFTypeDictionaryKeyCallBacks")),
                         valCb=ctypes.addressof(ctypes.c_char.in_dll(cf, "kCFTypeDictionaryValueCallBacks")),
                         str_t=cf.CFStringGetTypeID(), num_t=cf.CFNumberGetTypeID())
            AVAILABLE = True
        except Exception:  # noqa: BLE001
            _libs["failed"] = True
            AVAILABLE = False
    return AVAILABLE


_UTF8 = 0x08000100
_kCFNumberLongLongType = 11
_kCFNumberDoubleType = 13


def _cfstr(s: str) -> int:
    return _libs["cf"].CFStringCreateWithCString(None, s.encode(), _UTF8)


def _get(d: int | None, key: str) -> Any:
    """Value of `key` in a CFDictionary as a Python str / float / raw pointer (sub-dictionary), or None."""
    if not d:
        return None
    cf = _libs["cf"]
    k = _cfstr(key)
    try:
        v = cf.CFDictionaryGetValue(d, k)
    finally:
        cf.CFRelease(k)
    if not v:
        return None
    t = cf.CFGetTypeID(v)
    if t == _libs["str_t"]:
        buf = ctypes.create_string_buffer(512)
        return buf.value.decode("utf-8", "replace") if cf.CFStringGetCString(v, buf, 512, _UTF8) else None
    if t == _libs["num_t"]:
        out = ctypes.c_double()
        return out.value if cf.CFNumberGetValue(v, _kCFNumberDoubleType, ctypes.byref(out)) else None
    return v


def decode(path: str, max_side: int | None = None) -> tuple[Image.Image, dict[str, Any]]:
    if not _load():
        raise RuntimeError("HEIC/HEIF decoding needs macOS")
    cf, io, cg = _libs["cf"], _libs["io"], _libs["cg"]
    if not os.path.exists(path):
        raise FileNotFoundError(path)
    if not os.access(path, os.R_OK):
        raise PermissionError(path)
    raw = os.fsencode(path)
    url = cf.CFURLCreateFromFileSystemRepresentation(None, raw, len(raw), False)
    src = props = img = ctx = cs = opts = None
    keys: list[int] = []
    vals: list[int] = []
    try:
        src = io.CGImageSourceCreateWithURL(url, None)
        if not src:
            raise ValueError("cannot open image")
        props = io.CGImageSourceCopyPropertiesAtIndex(src, 0, None)
        if not props:
            raise ValueError("cannot read image")
        pw, ph = _get(props, "PixelWidth"), _get(props, "PixelHeight")
        if not pw or not ph:
            raise ValueError("cannot read image size")
        o = _get(props, "Orientation")
        orientation = int(o) if o else None
        exif, tiff = _get(props, "{Exif}"), _get(props, "{TIFF}")
        meta = {
            "capture_time": (_get(exif, "DateTimeOriginal") if isinstance(exif, int) else None)
            or (_get(tiff, "DateTime") if isinstance(tiff, int) else None),
            "camera_make": _get(tiff, "Make") if isinstance(tiff, int) else None,
            "camera_model": _get(tiff, "Model") if isinstance(tiff, int) else None,
            "orientation": orientation,
            "pixel_size": (int(pw), int(ph)),
        }
        side = int(min(max_side, max(pw, ph)) if max_side else max(pw, ph))
        n = ctypes.c_longlong(side)
        num = cf.CFNumberCreate(None, _kCFNumberLongLongType, ctypes.byref(n))
        true = _libs["cfTrue"].value
        for k, v in (("kCGImageSourceCreateThumbnailFromImageAlways", true), ("kCGImageSourceCreateThumbnailWithTransform", true),
                     ("kCGImageSourceThumbnailMaxPixelSize", num)):
            keys.append(ctypes.c_void_p.in_dll(io, k).value)
            vals.append(v)
        ka, va = (ctypes.c_void_p * 3)(*keys), (ctypes.c_void_p * 3)(*vals)
        opts = cf.CFDictionaryCreate(None, ka, va, 3, _libs["keyCb"], _libs["valCb"])
        cf.CFRelease(num)
        img = io.CGImageSourceCreateThumbnailAtIndex(src, 0, opts)
        if not img:
            raise ValueError("cannot decode image")
        w, h = cg.CGImageGetWidth(img), cg.CGImageGetHeight(img)
        buf = ctypes.create_string_buffer(w * h * 4)
        cs = cg.CGColorSpaceCreateWithName(_libs["srgb"].value)
        ctx = cg.CGBitmapContextCreate(buf, w, h, 8, w * 4, cs, 5)  # kCGImageAlphaNoneSkipLast → RGBX
        if not ctx:
            raise ValueError("cannot allocate image buffer")
        cg.CGContextDrawImage(ctx, _CGRect(0, 0, w, h), img)
        out = Image.frombuffer("RGBX", (w, h), buf.raw, "raw", "RGBX", 0, 1).convert("RGB")
        return out, meta
    finally:
        for p, rel in ((ctx, cg.CGContextRelease), (img, cg.CGImageRelease), (cs, cg.CGColorSpaceRelease)):
            if p:
                rel(p)
        for p in (opts, props, src, url):
            if p:
                cf.CFRelease(p)
