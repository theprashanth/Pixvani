# AI Models & Licences

Phase 1 uses **no ML models**. Engine dependencies: NumPy (BSD-3), OpenCV (Apache-2.0), Pillow (MIT-CMU).

Candidates to evaluate before Phase 3/4 (licence must permit commercial use + redistribution, offline, arm64):

| Purpose | Candidate | Licence notes |
|---|---|---|
| Face detection | OpenCV YuNet | Apache-2.0 (in OpenCV Zoo) — preferred |
| Face detection | SCRFD / RetinaFace (InsightFace) | Code MIT, **pretrained weights non-commercial** — avoid without permission |
| Face embeddings | OpenCV SFace | Apache-2.0 — preferred starting point; accuracy to benchmark |
| Face embeddings | ArcFace (InsightFace) | weights non-commercial — avoid |
| Image embeddings | OpenCLIP ViT-B/32 (LAION weights) | MIT code, weights broadly permissive — verify per checkpoint |
| Image embeddings | DINOv2 | Apache-2.0 — strong for near-duplicates |
| Landmarks / eyes | MediaPipe Face Landmarker | Apache-2.0 |
| Perceptual hashes | imagehash (BSD-2) or own implementation | — |

Runtime: ONNX Runtime with CoreML execution provider (verify per-op support), CPU fallback. No CUDA assumed.
Every installed model will be recorded in `model_versions` with version, licence and SHA-256.
