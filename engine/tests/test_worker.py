import json
import os
import subprocess
import sys
import unittest

ENGINE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ENGINE_DIR)

from pixvani_engine.protocol import ProtocolError, parse_request  # noqa: E402

WORKER = os.path.join(ENGINE_DIR, "workers", "main.py")


def run_worker(lines: list[str]) -> list[dict]:
    proc = subprocess.run([sys.executable, "-u", WORKER], input="\n".join(lines) + "\n", capture_output=True, text=True, timeout=60)
    return [json.loads(l) for l in proc.stdout.splitlines() if l.strip()]


class ProtocolTests(unittest.TestCase):
    def test_rejects_invalid_json(self):
        with self.assertRaises(ProtocolError):
            parse_request("{not json")

    def test_requires_id_and_type(self):
        with self.assertRaises(ProtocolError):
            parse_request(json.dumps({"type": "health"}))
        with self.assertRaises(ProtocolError):
            parse_request(json.dumps({"id": "1"}))

    def test_payload_must_be_object(self):
        with self.assertRaises(ProtocolError):
            parse_request(json.dumps({"id": "1", "type": "health", "payload": [1]}))


class WorkerTests(unittest.TestCase):
    def test_health_reports_real_capabilities(self):
        out = run_worker([json.dumps({"id": "a", "type": "health"})])
        self.assertEqual(len(out), 1)
        self.assertTrue(out[0]["ok"])
        data = out[0]["data"]
        self.assertIn("core_imaging", data["capabilities"])
        self.assertIsInstance(data["required_models"], list)
        self.assertEqual(data["protocol_version"], 1)

    def test_bad_message_does_not_kill_worker(self):
        out = run_worker(["garbage", json.dumps({"id": "b", "type": "nope"}), json.dumps({"id": "c", "type": "health"})])
        self.assertEqual([o["ok"] for o in out], [False, False, True])

    def test_shutdown_exits(self):
        out = run_worker([json.dumps({"id": "s", "type": "shutdown"}), json.dumps({"id": "after", "type": "health"})])
        self.assertEqual(len(out), 1)
        self.assertEqual(out[0]["type"], "shutdown")


if __name__ == "__main__":
    unittest.main()
