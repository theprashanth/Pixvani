import os
import sys
import unittest

import cv2
import numpy as np

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from pixvani_engine.quality import analyze  # noqa: E402


def scene(seed=3):
    rng = np.random.default_rng(seed)
    im = np.full((900, 1200, 3), 128, np.uint8)
    for _ in range(80):
        x, y = rng.integers(0, 1150), rng.integers(0, 850)
        cv2.rectangle(im, (int(x), int(y)), (int(x) + 40, int(y) + 30), tuple(int(c) for c in rng.integers(0, 255, 3)), -1)
    return im


class GlobalMetricsTests(unittest.TestCase):
    def test_blur_lowers_sharpness(self):
        im = scene()
        sharp = analyze.global_metrics(im)["sharpness"]
        soft = analyze.global_metrics(cv2.GaussianBlur(im, (0, 0), 4))["sharpness"]
        self.assertGreater(sharp, soft * 5)

    def test_sharp_subject_on_soft_background_keeps_high_sharpness(self):
        im = cv2.GaussianBlur(scene(), (0, 0), 6)
        im[300:600, 400:800] = scene(9)[300:600, 400:800]  # sharp "subject" in the middle
        m = analyze.global_metrics(im)
        self.assertGreater(m["sharpness"], m["sharpness_global"] * 2)

    def test_exposure_and_noise(self):
        im = scene()
        bright = analyze.global_metrics(np.clip(im.astype(int) + 140, 0, 255).astype(np.uint8))
        self.assertGreater(bright["clipped_highlights"], 0.5)
        dark = analyze.global_metrics((im * 0.02).astype(np.uint8))
        self.assertGreater(dark["crushed_shadows"], 0.5)
        noisy = np.clip(im.astype(float) + np.random.default_rng(1).normal(0, 12, im.shape), 0, 255).astype(np.uint8)
        self.assertGreater(analyze.global_metrics(noisy)["noise"], analyze.global_metrics(im)["noise"] + 2)


class FaceMetricsTests(unittest.TestCase):
    def test_face_without_landmarks_reports_eyes_not_found_but_measures_sharpness(self):
        os.environ.setdefault("PIXVANI_MODELS_DIR", os.path.expanduser("~/.cache/pixvani-test-models"))
        if analyze._models.model_path(analyze.LANDMARKER_ID) is None:
            self.skipTest("eye-state model not installed")
        m = analyze.face_metrics(scene(), [0.4, 0.4, 0.15, 0.2])  # a box over plain shapes, not a face
        self.assertFalse(m["eyes_found"])
        self.assertIn("sharpness", m)

    def test_small_faces_read_eyes_from_the_full_resolution_original(self):
        os.environ.setdefault("PIXVANI_MODELS_DIR", os.path.expanduser("~/.cache/pixvani-test-models"))
        if analyze._models.model_path(analyze.LANDMARKER_ID) is None:
            self.skipTest("eye-state model not installed")
        import tempfile
        big = cv2.resize(scene(), (4800, 3600), interpolation=cv2.INTER_NEAREST)
        with tempfile.TemporaryDirectory() as d:
            path = os.path.join(d, "group.jpg")
            cv2.imwrite(path, big)
            small = [0.5, 0.5, 0.01, 0.0133]   # ~16 px in the 1600 px copy, 48 px in the original
            large = [0.2, 0.2, 0.1, 0.1333]    # ~160 px in the copy: eyes stay on the copy
            r = analyze.analyze_one({"id": 1, "path": path, "faces": [{"id": 1, "bbox": small}, {"id": 2, "bbox": large}]})
        self.assertTrue(r["ok"], r.get("error"))
        self.assertAlmostEqual(r["faces"][0]["eye_px"], 48, delta=1)
        self.assertAlmostEqual(r["faces"][1]["eye_px"], 160, delta=2)


if __name__ == "__main__":
    unittest.main()
