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
