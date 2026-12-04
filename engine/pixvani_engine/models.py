"""Model registry (engine/models.json) and installed-model verification.

Models live in the directory given by PIXVANI_MODELS_DIR (Electron sets it to userData/models).
A model counts as installed only when its file exists and its SHA-256 matches the registry.
"""
from __future__ import annotations

import hashlib
import json
import os
from typing import Any

REGISTRY_PATH = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "models.json")
_sha_cache: dict[str, tuple[int, int, str]] = {}


def registry() -> list[dict[str, Any]]:
    with open(REGISTRY_PATH, encoding="utf-8") as f:
        return json.load(f)["models"]


def models_dir() -> str | None:
    d = os.environ.get("PIXVANI_MODELS_DIR")
    return d if d and os.path.isdir(d) else None


def _sha256(path: str) -> str:
    st = os.stat(path)
    cached = _sha_cache.get(path)
    if cached and cached[0] == st.st_size and cached[1] == st.st_mtime_ns:
        return cached[2]
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    _sha_cache[path] = (st.st_size, st.st_mtime_ns, h.hexdigest())
    return h.hexdigest()


def model_path(model_id: str) -> str | None:
    """Absolute path of a verified installed model, else None."""
    d = models_dir()
    if not d:
        return None
    for m in registry():
        if m["id"] == model_id:
            p = os.path.join(d, m["file"])
            try:
                return p if os.path.getsize(p) == m["size"] and _sha256(p) == m["sha256"] else None
            except OSError:
                return None
    return None


def status() -> list[dict[str, Any]]:
    return [{"id": m["id"], "installed": model_path(m["id"]) is not None} for m in registry()]
