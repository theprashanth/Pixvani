import hashlib
import io
import os
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import numpy as np  # noqa: E402
from PIL import Image, ImageDraw  # noqa: E402

from pixvani_engine.duplicates.hashing import hash_batch  # noqa: E402


def hamming(a, b):
    return bin(int(a, 16) ^ int(b, 16)).count("1")


def scene(seed, shift=0):
    rng = np.random.default_rng(seed)
    im = Image.new("RGB", (600, 400), tuple(int(x) for x in rng.integers(40, 200, 3)))
    d = ImageDraw.Draw(im)
    for _ in range(10):
        x, y, r = (int(v) for v in rng.integers([0, 0, 20], [600, 400, 120]))
        d.ellipse((x - r + shift, y - r, x + r + shift, y + r), fill=tuple(int(v) for v in rng.integers(0, 255, 3)))
    return im


class HashTests(unittest.TestCase):
    def setUp(self):
        self.d = tempfile.mkdtemp()

    def save(self, im, name, **kw):
        p = os.path.join(self.d, name)
        im.save(p, **kw)
        return p

    def run_items(self, paths, want_sha=True):
        return hash_batch([{"id": i, "path": p, "thumb_path": p, "want_sha": want_sha} for i, p in enumerate(paths)])

    def test_sha_matches_file_bytes(self):
        p = self.save(scene(1), "a.jpg", quality=90)
        [r] = self.run_items([p])
        self.assertEqual(r["sha256"], hashlib.sha256(open(p, "rb").read()).hexdigest())

    def test_reencoded_copy_is_perceptually_identical(self):
        a = self.save(scene(1), "a.jpg", quality=95)
        b = self.save(scene(1).resize((300, 200)), "b.jpg", quality=60)
        ra, rb = self.run_items([a, b])
        self.assertNotEqual(ra["sha256"], rb["sha256"])
        self.assertLessEqual(hamming(ra["phash"], rb["phash"]), 4)

    def test_different_scenes_are_far_apart(self):
        rs = self.run_items([self.save(scene(s), f"{s}.jpg") for s in range(1, 6)])
        for i in range(len(rs)):
            for j in range(i + 1, len(rs)):
                self.assertGreater(hamming(rs[i]["phash"], rs[j]["phash"]), 12)

    def test_missing_file(self):
        [r] = self.run_items([os.path.join(self.d, "nope.jpg")])
        self.assertFalse(r["ok"])
        self.assertTrue(r.get("missing"))


if __name__ == "__main__":
    unittest.main()
