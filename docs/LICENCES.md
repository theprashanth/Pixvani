# Licence review (Phase 10, 2026-12-04)

**2026-12-06: Pixvani is now used personally, not sold.** Non-commercial model licences are accepted (see ArcFace below); revisit this table before any commercial release.

Originally: Pixvani is a closed-source commercial app. Everything it ships must allow commercial use and redistribution, and
nothing may be GPL. LGPL libraries are allowed only as separate dynamic libraries that a user can replace; the app
ships their licence texts and source offers.

## Outcome

| Item | Licence | Shipped? | Notes |
|---|---|---|---|
| **pillow-heif** → libheif + **libx265** | BSD-3 / LGPL-3.0 / **GPL-2.0** | **Removed** | libheif links straight to the x265 *encoder* (GPL), so it can't be shipped. HEIC/HEIF is now decoded by macOS ImageIO (`engine/pixvani_engine/imageio_mac.py`, via ctypes). Result: no HEVC code ships. |
| Electron (+ Chromium, Node) | MIT + Chromium third-party licences | yes | Ship `LICENSE` and `LICENSES.chromium.html` from the Electron dist. |
| react, react-dom, scheduler, zustand, zod | MIT | yes | |
| lucide-react | ISC | yes | |
| Inter (`@fontsource-variable/inter`) | OFL-1.1 | yes | Font embedded in the app; OFL allows bundling. Don't sell the font on its own. |
| numpy | BSD-3 (+ bundled OpenBLAS BSD-3, others permissive) | yes | |
| Pillow | MIT-CMU (HPND) | yes | |
| opencv-python-headless / opencv-contrib-python | Apache-2.0 | yes | The wheels bundle FFmpeg (**LGPL-2.1**, dynamic `libav*.dylib`), OpenSSL 3 (Apache-2.0), dav1d (BSD-2), libvpx (BSD-3), X11/xcb (MIT), liblzma (0BSD). FFmpeg is LGPL and replaceable as shipped. Pixvani never uses video I/O. |
| onnxruntime | MIT | yes | |
| mediapipe | Apache-2.0 | yes | Pulls in opencv-contrib-python, matplotlib (PSF-style, permissive), sounddevice + PortAudio (MIT), absl-py, flatbuffers (Apache-2.0) and protobuf (BSD-3). Pixvani only uses `mediapipe.tasks` (Face Landmarker). |
| rawpy → LibRaw | MIT / **LGPL-2.1 or CDDL-1.0** | yes | LibRaw is dual-licensed; we use it under **CDDL-1.0**, unmodified, as a separate dylib. Also bundled: lcms2 (MIT), JasPer (JasPer licence, MIT-style), libjpeg-turbo (IJG / BSD-3). |
| certifi | MPL-2.0 | yes | File-level copyleft, shipped unmodified. Licence text included. |
| python-dateutil, pyparsing, packaging, cffi, pycparser, contourpy, cycler, kiwisolver, fonttools, tzdata | BSD / MIT / Apache-2.0 | yes | Transitive dependencies of matplotlib and mediapipe. |
| Python runtime | PSF-2.0 | yes | |
| Models: YuNet (MIT), SFace (Apache-2.0), DINOv2-small (Apache-2.0), MediaPipe Face Landmarker (Apache-2.0) | — | downloaded on first run | SHA-256-pinned in `engine/models.json`. |
| Model: ArcFace R50 (InsightFace buffalo_l `w600k_r50`) | **Non-commercial research only** | downloaded on first run | Accepted because Pixvani is used personally (user, 2026-12-06). Must be removed or relicensed before any commercial release. |

Dev-only tools (vite, electron-vite, vitest, typescript, tailwind compiler, @types) are not shipped. The CSS that
Tailwind generates is our own.

## What the packaged app must contain

- A `Third-party notices` file with every licence text above, reachable from Help → About. Generate it at
  packaging time from the npm lockfile and the engine's `importlib.metadata`, plus the bundled native-library
  licences (FFmpeg, LibRaw, lcms2, JasPer, libjpeg-turbo, OpenSSL, PortAudio, X11).
- For the LGPL FFmpeg dylibs: their licence text, a written offer of the exact source version, and no static
  linking or code signing that stops a user replacing them. (On macOS, signing still allows a user to re-sign after
  replacing a library.)

## How to re-check

```bash
engine/.venv/bin/python -c "from importlib.metadata import distributions as d; [print(x.metadata['Name'], x.metadata.get('License-Expression') or x.metadata.get('License','')[:40]) for x in d()]"
find engine/.venv/lib/python3*/site-packages -name '*.dylib' | xargs -n1 basename | sort
```

Any new `.dylib` must be identified before release. A GPL library blocks release.
