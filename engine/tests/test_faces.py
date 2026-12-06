import os
import sys
import tempfile
import unittest

import numpy as np

ENGINE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ENGINE_DIR)

from pixvani_engine import models  # noqa: E402
from pixvani_engine.faces import analyze  # noqa: E402

TEST_MODELS = os.environ.get("PIXVANI_TEST_MODELS", os.path.expanduser("~/.cache/pixvani-test-models"))


class RegistryTests(unittest.TestCase):
    def test_registry_is_complete_and_pinned(self):
        reg = models.registry()
        self.assertEqual({m["id"] for m in reg}, {"yunet-face-detector", "sface-face-embedding", "dinov2-small", "mediapipe-face-landmarker", "arcface-r50"})
        for m in reg:
            self.assertRegex(m["sha256"], r"^[0-9a-f]{64}$")
            # Permissive licences, except ArcFace: non-commercial, accepted because Pixvani is used personally (2026-12-06).
            if m["id"] == "arcface-r50":
                self.assertIn("non-commercial", m["license"])
            else:
                self.assertIn(m["license"], {"MIT", "Apache-2.0"})
            self.assertTrue(m["url"].startswith("https://"))

    def test_not_installed_without_verified_files(self):
        with tempfile.TemporaryDirectory() as d:
            open(os.path.join(d, "face_detection_yunet_2023mar.onnx"), "wb").write(b"x" * 232589)  # right size, wrong bytes
            os.environ["PIXVANI_MODELS_DIR"] = d
            try:
                self.assertTrue(all(not s["installed"] for s in models.status()))
            finally:
                del os.environ["PIXVANI_MODELS_DIR"]


class NmsTests(unittest.TestCase):
    def test_merges_overlapping_detections_keeping_the_best(self):
        a = np.zeros(15, np.float32); a[:4] = [10, 10, 50, 50]; a[14] = 0.9
        b = a.copy(); b[:4] = [12, 12, 50, 50]; b[14] = 0.95
        c = a.copy(); c[:4] = [200, 200, 40, 40]; c[14] = 0.7
        out = analyze.nms([a, b, c])
        self.assertEqual(len(out), 2)
        self.assertAlmostEqual(float(out[0][14]), 0.95, places=5)


@unittest.skipUnless(os.path.isdir(TEST_MODELS), "models not installed (run npm test once to install them)")
class AnalyzeTests(unittest.TestCase):
    def setUp(self):
        os.environ["PIXVANI_MODELS_DIR"] = TEST_MODELS

    def tearDown(self):
        os.environ.pop("PIXVANI_MODELS_DIR", None)

    def test_photo_without_faces_gets_scene_embedding_and_no_faces(self):
        from PIL import Image

        with tempfile.TemporaryDirectory() as d:
            p = os.path.join(d, "sky.jpg")
            Image.new("RGB", (1200, 800), (90, 140, 210)).save(p)
            before = open(p, "rb").read()
            r = analyze.analyze_batch([{"id": 1, "path": p}], 1)[0]
            self.assertTrue(r["ok"], r)
            self.assertEqual(r["faces"], [])
            emb = np.frombuffer(__import__("base64").b64decode(r["image_embedding"]), "<f4")
            self.assertEqual(emb.shape, (384,))
            self.assertAlmostEqual(float(np.linalg.norm(emb)), 1.0, places=3)
            self.assertEqual(open(p, "rb").read(), before)  # source untouched

    def test_reference_photo_without_a_face_is_refused_and_writes_nothing(self):
        from PIL import Image

        with tempfile.TemporaryDirectory() as d:
            p, crop = os.path.join(d, "sky.jpg"), os.path.join(d, "refs", "1.jpg")
            Image.new("RGB", (1200, 800), (90, 140, 210)).save(p)
            r = analyze.reference_face(p, crop)
            self.assertFalse(r["ok"])
            self.assertTrue(r.get("no_face"))
            self.assertFalse(os.path.exists(crop))
            self.assertTrue(analyze.reference_face("/nonexistent/x.jpg", crop).get("missing"))
            g = analyze.reference_face(p, crop, all_faces=True)  # group mode refuses a faceless photo the same way
            self.assertFalse(g["ok"])
            self.assertTrue(g.get("no_face"))
            self.assertEqual(os.listdir(d), ["sky.jpg"])

    def test_group_crop_paths_are_numbered_beside_the_base(self):
        self.assertEqual(analyze.group_crop_path("/r/1/123-0.jpg", 2), "/r/1/123-0-2.jpg")

    def test_missing_file_is_reported(self):
        r = analyze.analyze_batch([{"id": 2, "path": "/nonexistent/x.jpg"}], 1)[0]
        self.assertFalse(r["ok"])
        self.assertTrue(r.get("missing"))



class ArcFaceTests(unittest.TestCase):
    def test_alignment_recovers_a_similarity_transform(self):
        from pixvani_engine.faces.analyze import ARC_DST, _similarity

        th, sc = 0.3, 1.7
        R = np.array([[np.cos(th), -np.sin(th)], [np.sin(th), np.cos(th)]])
        src = (ARC_DST - ARC_DST.mean(0)) @ R.T * sc + [400, 300]
        M = _similarity(src, ARC_DST)
        self.assertLess(float(np.abs(np.c_[src, np.ones(5)] @ M.T - ARC_DST).max()), 1e-6)

    def test_identify_without_the_model_says_so(self):
        from unittest import mock
        from pixvani_engine.faces import analyze

        with mock.patch.object(analyze, "_arc", None), mock.patch.object(analyze.models, "model_path", lambda _id: None):
            out = analyze.identify_one({"id": 1, "path": "/nonexistent.jpg", "faces": []})
        self.assertFalse(out["ok"])
        self.assertTrue(out.get("models_missing"))
