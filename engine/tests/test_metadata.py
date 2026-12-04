import hashlib
import os
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from PIL import Image  # noqa: E402

from pixvani_engine.scanner.metadata import process_batch  # noqa: E402


def sha(p):
    return hashlib.sha256(open(p, "rb").read()).hexdigest()


class MetadataTests(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.mkdtemp()
        self.src = os.path.join(self.dir, "src")
        self.cache = os.path.join(self.dir, "cache")
        os.makedirs(self.src)
        # 400x200 landscape JPEG with EXIF orientation 6 (rotate 90° CW) and capture time.
        img = Image.new("RGB", (400, 200), (200, 30, 30))
        exif = Image.Exif()
        exif[271] = "Canon"
        exif[272] = "EOS R5"
        exif[274] = 6
        exif.get_ifd(0x8769)[36867] = "2025:01:24 18:30:05"
        self.jpg = os.path.join(self.src, "DSC_0001.JPG")
        img.save(self.jpg, "JPEG", exif=exif)
        self.png = os.path.join(self.src, "b.png")
        Image.new("RGBA", (100, 50)).save(self.png)
        self.bad = os.path.join(self.src, "corrupt.jpg")
        open(self.bad, "wb").write(b"not an image at all")

    def item(self, i, p):
        return {"id": i, "path": p, "thumb_path": os.path.join(self.cache, f"{i}.jpg")}

    def test_extracts_exif_and_orients_thumbnail(self):
        before = sha(self.jpg)
        [r] = process_batch([self.item(1, self.jpg)], 128)
        self.assertTrue(r["ok"], r)
        self.assertEqual((r["camera_make"], r["camera_model"], r["orientation"]), ("Canon", "EOS R5", 6))
        self.assertEqual(r["capture_time"], "2025-01-24T18:30:05")
        self.assertEqual((r["width"], r["height"]), (200, 400))  # displayed (oriented) size
        with Image.open(os.path.join(self.cache, "1.jpg")) as t:
            self.assertEqual(t.size, (64, 128))  # portrait after transpose
        self.assertEqual(sha(self.jpg), before, "source file must be untouched")
        self.assertEqual(sorted(os.listdir(self.src)), ["DSC_0001.JPG", "b.png", "corrupt.jpg"], "nothing written to source")

    def test_png_with_alpha(self):
        [r] = process_batch([self.item(2, self.png)], 128)
        self.assertTrue(r["ok"])
        self.assertIsNone(r["capture_time"])

    def test_corrupt_and_missing_are_reported_not_fatal(self):
        res = process_batch([self.item(3, self.bad), self.item(4, os.path.join(self.src, "gone.jpg")), self.item(5, self.png)], 128)
        self.assertFalse(res[0]["ok"])
        self.assertTrue(res[0].get("unsupported"))
        self.assertTrue(res[1].get("missing"))
        self.assertTrue(res[2]["ok"])


if __name__ == "__main__":
    unittest.main()
