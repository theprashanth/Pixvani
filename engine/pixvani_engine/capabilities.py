"""Reports what this engine installation can genuinely do. Never claims a capability it cannot verify."""
from __future__ import annotations

import importlib
import platform
import sys
from typing import Any


def _try_import(name: str) -> tuple[bool, str | None]:
    try:
        mod = importlib.import_module(name)
        return True, getattr(mod, "__version__", None)
    except Exception:  # noqa: BLE001 - any import failure means unavailable
        return False, None


# Models required by the pipeline stages implemented in this build (Phase 4: faces + image embeddings).
# Defined in engine/models.json; see AI_MODELS.md for the comparison and licences.
from pixvani_engine import models as _models  # noqa: E402

REQUIRED_MODELS: list[dict[str, Any]] = _models.registry()


def detect() -> dict[str, Any]:
    numpy_ok, numpy_v = _try_import("numpy")
    cv2_ok, cv2_v = _try_import("cv2")
    pil_ok, pil_v = _try_import("PIL")
    from pixvani_engine import imageio_mac

    heif_ok = imageio_mac._load()
    raw_ok, _ = _try_import("rawpy")
    ort_ok, ort_v = _try_import("onnxruntime")
    providers: list[str] = []
    if ort_ok:
        try:
            import onnxruntime as ort  # type: ignore

            providers = list(ort.get_available_providers())
        except Exception:  # noqa: BLE001
            providers = []
    return {
        "python": sys.version.split()[0],
        "platform": f"{platform.system()} {platform.machine()}",
        "versions": {"numpy": numpy_v, "opencv": cv2_v, "pillow": pil_v, "onnxruntime": ort_v},
        "capabilities": {
            "core_imaging": numpy_ok and cv2_ok and pil_ok,
            "heif_decoding": heif_ok,
            "raw_decoding": raw_ok,
            "onnx_runtime": ort_ok,
            "coreml_provider": "CoreMLExecutionProvider" in providers,
        },
        "required_models": _models.status(),
    }
