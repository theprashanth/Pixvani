# Pixvani — Session Handoff (after Phase 3)

_Last updated: 2026-12-04. Read this first when continuing in a new session._

## Where we are
- **Phases 1–3 are complete** and committed on `main`. Details per phase: [PROGRESS.md](PROGRESS.md).
  1. Foundation: Electron app, dashboard, wizard, SQLite, secure IPC, Python engine worker.
  2. Storage: discovery, EXIF, thumbnails, checkpointed and pausable scan jobs, crash and disconnect recovery.
  3. Duplicates: SHA-256 + pHash/dHash/pixel signature, exact / visually-identical / similar-shot grouping with anti-chaining, locked manual decisions, Selections review screen.
- **Phase 4 (faces) is complete**; see PROGRESS.md and AI_MODELS.md. **Next: Phase 5, quality analysis.** Test models install via the app installer into `~/.cache/pixvani-test-models` on the first `npm test` (needs the internet once).
- The authoritative product spec is "Pixvani Master Development Specification v3.0" (summary in [PRODUCT_SPEC.md](PRODUCT_SPEC.md)). Its rules still apply: no fake results, no source modification, everything local, licences checked before using any model.

## How to run (fresh clone)
```bash
npm install
npm run engine:setup        # creates engine/.venv (numpy, opencv, pillow, rawpy, pillow-heif)
npm run dev                 # or: npm run build && npm start
npm test                    # 29 TS tests (incl. real-engine integration tests; needs engine/.venv)
npm run test:engine         # 13 Python tests
npm run typecheck
```
UI screenshots without clicking around: `PIXVANI_USERDATA=<tmp> PIXVANI_SHOTS=<tmp>/shots PIXVANI_PAGES="Dashboard,Selections" npx electron scripts/capture-ui.mjs` (after `npm run build`). Optional: `PIXVANI_EVAL="window.pixvani.processing.start(1)"` runs JS in the page first; `PIXVANI_THEMES=light,dark`.

## Code map (what to touch for Phase 4)
| Area | File(s) |
|---|---|
| Pipeline orchestration (stages, checkpoints, pause/resume, progress) | `apps/desktop/electron/services/processing.ts` — stages: discovery → metadata → fingerprints → grouping. Add `faces` (and later `embeddings`) between fingerprints and grouping. |
| Engine worker protocol (JSON lines) | `engine/workers/main.py` (handlers `health`, `extract_metadata`, `hash_images`), `engine/pixvani_engine/protocol.py` |
| Engine capabilities and required models (drives the "AI Engine Ready" status) | `engine/pixvani_engine/capabilities.py` → `REQUIRED_MODELS` (currently empty) |
| Grouping algorithm (pure, unit-tested) | `apps/desktop/electron/analysis/duplicates.ts` — extend similar-shot pair scoring with face-set matching and image-embedding similarity |
| Group persistence and manual locking | `database/repositories/groups.ts` |
| Schema | `database/migrations/00N_*.sql` + `database/migrations/index.ts` (append-only; next is `004`) |
| Review UI | `apps/desktop/renderer/src/pages/Selections.tsx`; Processing stepper in `pages/Processing.tsx` (`PIPELINE` has a `faces` placeholder marked Phase 4) |
| Settings (model status, sensitivities) | `apps/desktop/renderer/src/pages/Settings.tsx` |
| Docs to keep updated | PROGRESS.md, CHANGELOG.md, AI_MODELS.md, TESTING.md, DEVELOPMENT_ROADMAP.md, ARCHITECTURE.md |

## First task for the next session: compare models, then start Phase 4
Do the comparison with real numbers before writing pipeline code, record it in **AI_MODELS.md**, and confirm the choice with the user.

### Candidates to compare
| Role | Candidate | Licence (verify!) | Notes |
|---|---|---|---|
| Face detection | **OpenCV YuNet** (`face_detection_yunet_2023mar.onnx`, OpenCV Zoo) | Apache-2.0 | ~230 KB, runs via `cv2.FaceDetectorYN`, already a dependency. Returns 5 landmarks. Check small faces in large group photos (try tiled or upscaled detection). |
| Face detection | SCRFD / RetinaFace (InsightFace) | Code MIT, **pretrained weights non-commercial** | Benchmark only; do not ship without permission. |
| Face detection | MediaPipe Face Detector (BlazeFace) | Apache-2.0 | Short-range model is weak on small, distant faces. |
| Face embedding | **OpenCV SFace** (`face_recognition_sface_2021dec.onnx`) | Apache-2.0 | 128-D, via `cv2.FaceRecognizerSF`, uses YuNet alignment. Measure same/different-person separation. |
| Face embedding | ArcFace / buffalo_l (InsightFace) | **non-commercial weights** | Accuracy reference only. |
| Landmarks / eye openness | MediaPipe Face Landmarker (478 pts + blendshapes incl. `eyeBlink`) | Apache-2.0 | Useful for Phase 5 (eye openness); adds the `mediapipe` dependency (check arm64 wheel for Python 3.13). |
| Image embedding (scene similarity) | **DINOv2 ViT-S/14** (ONNX export) | Apache-2.0 | Strong for near-duplicates; ~85 MB. |
| Image embedding | OpenCLIP ViT-B/32 (LAION-2B) | MIT code; check the weights | ~350 MB. |
| Runtime | ONNX Runtime (+ CoreML execution provider) | MIT | `onnxruntime` arm64 wheel; verify which ops CoreML actually runs, with CPU fallback. No CUDA on Apple Silicon. |

### What to measure (M4, 16 GB)
- Detection recall on group photos (count faces found per image, including small faces); false positives.
- Embedding separation: same-person vs different-person cosine distributions, and the best threshold.
- Speed (ms per image or face) on CPU and on CoreML; peak memory; model file size.
- Licence, redistribution and offline download plan: models go in `userData/models` or are bundled, recorded in the `model_versions` table with SHA-256.
- **Test data:** there are no real wedding photos in the repo, and none may be committed. Ask the user for a small private sample folder, or use permissively licensed public face images kept outside git. Report results honestly; do not claim accuracy that was not measured.

### Phase 4 scope after the model choice (from the spec)
- Engine: face detection (bounding box, confidence, landmarks, size, orientation, visibility), face embeddings, image embeddings. Batch inference, model loaded once, bounded workers.
- DB (migration 004): `faces` table (image_id, bbox, confidence, landmarks, embedding blob, cluster id), image-embedding column, anonymous project-scoped person clusters, optional user labels (Bride, Groom, Family, Friend, Relative). Never infer names or sensitive attributes. Add a "Clear facial data" action.
- Grouping: pair evidence = face-set match (Hungarian assignment on embeddings, tolerant of one occluded face) + person count + layout + image-embedding similarity + pHash + time. A person joining makes a separate group (TC4). Different families against the same backdrop stay separate (TC3). Keep complete-linkage anti-chaining and manual locks. Do not merge everything with the bride and groom in it.
- Status: `REQUIRED_MODELS` must list the Phase 4 models, so the engine only reports Ready when they are installed. Add model download/installation UI with an explanation that the internet is needed once.
- UI: face overlays and counts in Selections, merge/split groups, person clusters (optional labels).
- Tests: TC3, TC4 and TC6 with real face data; regression tests for Phase 3 behaviour.

## Decisions already made (do not re-litigate)
- Stack: Electron 45 + electron-vite + React 19 + Tailwind 4 + Zustand; SQLite via built-in `node:sqlite` (no native rebuilds); Python engine as a supervised child process.
- Renderer gets only the typed `window.pixvani` API. Paths must come from the native picker ("authorised roots").
- Nothing is written to source folders. Caches live in Electron `userData`.
- After grouping, projects are set to `in_review`. The "preview pick" in similar groups is the medoid, not the best photo (best photo comes in Phases 5–6).
- Commercial-use licences only for anything shipped.

## Known issues / follow-ups
- Similar-shot grouping on pHash alone splits a drifting sequence conservatively (flagged for review). Phase 4 should fix this.
- Thumbnail cache has no size limit. Grouping runs on the main thread (fine so far; move it to a worker if large projects stall).
- Speeds so far were measured on synthetic JPEGs only; real-camera and RAW benchmarks are pending (Phase 9).
- Undo in Selections is one step; full history is Phase 7.
