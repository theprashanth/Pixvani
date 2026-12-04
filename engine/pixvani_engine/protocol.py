"""Line-delimited JSON protocol between the Electron main process and the engine worker.

Request:  {"id": str, "type": str, "payload": object?}
Response: {"id": str, "ok": bool, "type": str, "data"?: object, "error"?: str}
Event:    {"event": str, "data": object}   (unsolicited, e.g. progress)
"""
from __future__ import annotations

import json
from typing import Any

MAX_LINE_BYTES = 1_000_000


class ProtocolError(ValueError):
    pass


def parse_request(line: str) -> dict[str, Any]:
    if len(line) > MAX_LINE_BYTES:
        raise ProtocolError("message too large")
    try:
        msg = json.loads(line)
    except json.JSONDecodeError as exc:
        raise ProtocolError(f"invalid JSON: {exc.msg}") from exc
    if not isinstance(msg, dict):
        raise ProtocolError("message must be an object")
    if not isinstance(msg.get("id"), str) or not msg["id"]:
        raise ProtocolError("missing string 'id'")
    if not isinstance(msg.get("type"), str) or not msg["type"]:
        raise ProtocolError("missing string 'type'")
    payload = msg.get("payload", {})
    if not isinstance(payload, dict):
        raise ProtocolError("'payload' must be an object")
    msg["payload"] = payload
    return msg


def ok(req_id: str, typ: str, data: Any) -> str:
    return json.dumps({"id": req_id, "ok": True, "type": typ, "data": data})


def err(req_id: str | None, typ: str | None, message: str) -> str:
    return json.dumps({"id": req_id, "ok": False, "type": typ, "error": message})
