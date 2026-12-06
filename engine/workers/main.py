"""Pixvani engine worker entry point. Managed by the Electron main process over stdin/stdout."""
from __future__ import annotations

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from pixvani_engine import ENGINE_VERSION, PROTOCOL_VERSION  # noqa: E402
from pixvani_engine import capabilities  # noqa: E402
from pixvani_engine.protocol import ProtocolError, err, ok, parse_request  # noqa: E402


def handle(msg: dict) -> tuple[str, bool]:
    """Returns (response_line, should_exit)."""
    typ = msg["type"]
    if typ == "health":
        info = capabilities.detect()
        info.update({"engine_version": ENGINE_VERSION, "protocol_version": PROTOCOL_VERSION, "pid": os.getpid()})
        return ok(msg["id"], typ, info), False
    if typ == "extract_metadata":
        items = msg["payload"].get("items")
        if not isinstance(items, list) or not all(
            isinstance(i, dict) and isinstance(i.get("id"), int) and isinstance(i.get("path"), str) and isinstance(i.get("thumb_path"), str)
            for i in items
        ):
            return err(msg["id"], typ, "payload.items must be a list of {id:int, path:str, thumb_path:str}"), False
        if len(items) > 256:
            return err(msg["id"], typ, "batch too large"), False
        size = int(msg["payload"].get("thumb_size", 512))
        workers = int(msg["payload"].get("workers", 4))
        from pixvani_engine.scanner.metadata import process_batch

        return ok(msg["id"], typ, {"results": process_batch(items, max(64, min(size, 2048)), workers)}), False
    if typ == "hash_images":
        items = msg["payload"].get("items")
        if not isinstance(items, list) or len(items) > 256 or not all(
            isinstance(i, dict) and isinstance(i.get("id"), int) and isinstance(i.get("path"), str) and isinstance(i.get("thumb_path"), str)
            for i in items
        ):
            return err(msg["id"], typ, "payload.items must be ≤256 of {id:int, path:str, thumb_path:str, want_sha?:bool}"), False
        from pixvani_engine.duplicates.hashing import hash_batch

        return ok(msg["id"], typ, {"results": hash_batch(items, int(msg["payload"].get("workers", 4)))}), False
    if typ == "analyze_faces":
        items = msg["payload"].get("items")
        if not isinstance(items, list) or len(items) > 64 or not all(
            isinstance(i, dict) and isinstance(i.get("id"), int) and isinstance(i.get("path"), str) for i in items
        ):
            return err(msg["id"], typ, "payload.items must be ≤64 of {id:int, path:str}"), False
        from pixvani_engine.faces.analyze import analyze_batch

        return ok(msg["id"], typ, {"results": analyze_batch(items, int(msg["payload"].get("workers", 3)))}), False
    if typ == "identify_faces":
        items = msg["payload"].get("items")
        if not isinstance(items, list) or len(items) > 64 or not all(
            isinstance(i, dict) and isinstance(i.get("id"), int) and isinstance(i.get("path"), str)
            and all(isinstance(f, dict) and isinstance(f.get("id"), int) and isinstance(f.get("landmarks"), list) and len(f["landmarks"]) == 10 for f in i.get("faces", []))
            for i in items
        ):
            return err(msg["id"], typ, "payload.items must be ≤64 of {id:int, path:str, faces:[{id:int, landmarks:[10 numbers]}]}"), False
        from pixvani_engine.faces.analyze import identify_batch

        return ok(msg["id"], typ, {"results": identify_batch(items, int(msg["payload"].get("workers", 3)))}), False
    if typ == "render_raw":
        p = msg["payload"]
        if not isinstance(p.get("path"), str) or not isinstance(p.get("out"), str):
            return err(msg["id"], typ, "payload needs path:str and out:str"), False
        from pixvani_engine.scanner.metadata import render_raw

        return ok(msg["id"], typ, render_raw(p["path"], p["out"])), False
    if typ == "reference_face":
        p = msg["payload"]
        if not isinstance(p.get("path"), str) or not isinstance(p.get("crop_out"), str):
            return err(msg["id"], typ, "payload needs path:str and crop_out:str"), False
        from pixvani_engine.faces.analyze import reference_face

        return ok(msg["id"], typ, reference_face(p["path"], p["crop_out"], all_faces=bool(p.get("all_faces")))), False
    if typ == "analyze_quality":
        items = msg["payload"].get("items")
        if not isinstance(items, list) or len(items) > 64 or not all(
            isinstance(i, dict) and isinstance(i.get("id"), int) and isinstance(i.get("path"), str)
            and all(isinstance(f, dict) and isinstance(f.get("id"), int) and isinstance(f.get("bbox"), list) and len(f["bbox"]) == 4 for f in i.get("faces", []))
            for i in items
        ):
            return err(msg["id"], typ, "payload.items must be ≤64 of {id:int, path:str, faces?:[{id:int, bbox:[x,y,w,h]}]}"), False
        from pixvani_engine.quality.analyze import analyze_batch as quality_batch

        return ok(msg["id"], typ, {"results": quality_batch(items, int(msg["payload"].get("workers", 3)))}), False
    if typ == "shutdown":
        return ok(msg["id"], typ, {"bye": True}), True
    return err(msg["id"], typ, f"unknown request type: {typ}"), False


def main() -> int:
    out = sys.stdout
    for raw in sys.stdin:
        line = raw.strip()
        if not line:
            continue
        try:
            msg = parse_request(line)
        except ProtocolError as exc:
            out.write(err(None, None, str(exc)) + "\n")
            out.flush()
            continue
        try:
            response, should_exit = handle(msg)
        except Exception as exc:  # noqa: BLE001 - report, never crash the worker silently
            response, should_exit = err(msg["id"], msg["type"], f"internal error: {exc}"), False
        out.write(response + "\n")
        out.flush()
        if should_exit:
            return 0
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
