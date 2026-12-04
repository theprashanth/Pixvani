#!/usr/bin/env bash
# Builds the self-contained engine runtime for the packaged macOS arm64 app:
# a relocatable CPython (python-build-standalone, pinned and SHA-256 verified) with the engine's requirements,
# trimmed of what the app never uses. Output: build/engine-runtime/python (copied into the app by electron-builder).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$ROOT/build/engine-runtime"
CACHE="$ROOT/build/cache"
VER="3.13.18+20261201"
FILE="cpython-${VER}-aarch64-apple-darwin-install_only_stripped.tar.gz"
URL="https://github.com/astral-sh/python-build-standalone/releases/download/20261201/cpython-3.13.18%2B20261201-aarch64-apple-darwin-install_only_stripped.tar.gz"
SHA="268742d897c489ab565f7d6d00079ddf27cf5960abae4901dfb9abe51a774474"

[ "$(uname -s)/$(uname -m)" = "Darwin/arm64" ] || { echo "Build the arm64 runtime on an Apple silicon Mac." >&2; exit 1; }
mkdir -p "$CACHE"
if [ ! -f "$CACHE/$FILE" ] || [ "$(shasum -a 256 "$CACHE/$FILE" | cut -d' ' -f1)" != "$SHA" ]; then
  echo "Downloading $FILE"
  curl -fL --retry 3 -o "$CACHE/$FILE.part" "$URL"
  mv "$CACHE/$FILE.part" "$CACHE/$FILE"
fi
GOT="$(shasum -a 256 "$CACHE/$FILE" | cut -d' ' -f1)"
[ "$GOT" = "$SHA" ] || { echo "SHA-256 mismatch for $FILE: $GOT" >&2; rm -f "$CACHE/$FILE"; exit 1; }

rm -rf "$OUT"; mkdir -p "$OUT"
tar -xzf "$CACHE/$FILE" -C "$OUT"   # → $OUT/python
PY="$OUT/python/bin/python3"
"$PY" -m pip install --no-cache-dir --disable-pip-version-check --only-binary=:all: -r "$ROOT/engine/requirements.txt"
# mediapipe pulls in opencv-contrib-python; both wheels write cv2/. Keep only the headless build (no GUI/Qt libs).
"$PY" -m pip uninstall -y -q opencv-contrib-python opencv-python 2>/dev/null || true
"$PY" -m pip install --no-cache-dir --disable-pip-version-check --only-binary=:all: --no-deps --force-reinstall \
  "opencv-python-headless==$("$PY" -c 'import importlib.metadata as m; print(m.version("opencv-python-headless"))')"

# Trim: never used by the app (tests, build tools, IDLE/Tk, pip itself, caches).
SP="$("$PY" -c 'import sysconfig; print(sysconfig.get_paths()["purelib"])')"
"$PY" -m pip uninstall -y -q pip setuptools wheel 2>/dev/null || true
rm -rf "$OUT/python/lib/python3.13/"{test,idlelib,tkinter,turtledemo,ensurepip,lib2to3} "$OUT/python/lib/"{tcl*,tk*,itcl*,thread*} "$OUT/python/share" "$OUT/python/include"
find "$OUT/python" -name '__pycache__' -type d -prune -exec rm -rf {} +
find "$SP" -path '*/tests' -type d -prune -exec rm -rf {} + 2>/dev/null || true

# Licence gate: no GPL library may ship (see docs/LICENCES.md).
if find "$OUT/python" -iname '*x265*' | grep -q .; then echo "GPL x265 found in the runtime" >&2; exit 1; fi
if "$PY" -m pip list 2>/dev/null | grep -qi '^opencv-\(contrib-\)\?python '; then echo "Extra OpenCV wheel in the runtime" >&2; exit 1; fi
"$PY" -c "import cv2, numpy, PIL, rawpy, onnxruntime, mediapipe; print('engine runtime OK', cv2.__version__, numpy.__version__)"
du -sh "$OUT/python"
