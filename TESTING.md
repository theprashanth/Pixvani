# Testing

| Command | Scope |
|---|---|
| `npm test` | Vitest: migrations, repositories, dashboard stats maths, folder scan, destination validation, path guard (symlink escape) |
| `npm run test:engine` | Python: protocol validation, worker health, error resilience, shutdown |
| `npm run typecheck` | main/preload/shared and renderer TS projects |
| `PIXVANI_USERDATA=… PIXVANI_SHOTS=… npx electron scripts/capture-ui.mjs` | Launches the built app in an isolated profile and saves screenshots (`PIXVANI_PAGES`, `PIXVANI_THEMES`) |

Executed spec cases: TC1 (exact duplicates), TC2/TC3 (separate setups — synthetic hashes), TC6 (time-distant shots), TC7 (unique preserved), TC9 (drive disconnection), TC12 (restart), TC13 (manual decision survives re-grouping). Remaining spec cases (duplicates, grouping, export integrity, disconnection, restart, benchmarks) are **not yet executed** — they depend on Phases 2–9. Fixture collections will live in `tests/fixtures` (synthetic) plus a private, user-supplied benchmark set never committed to git.

## Phase 4 tests
- `tests/faces.test.ts`: TC3 (different families with the same couple stay separate), TC4 (a person joining starts a new group), TC6 (same people at a different moment), drifting burst, no bride-and-groom chaining, Hungarian assignment, clustering. The embeddings are synthetic, calibrated to the measured SFace statistics.
- `tests/facesRepo.test.ts`: migration 004 storage, clusters and labels, clear facial data, merge/split locks.
- `tests/processing.test.ts`: the real pipeline with the real models (installed once to `~/.cache/pixvani-test-models` by the app installer; override with `PIXVANI_TEST_MODELS`).
- `engine/tests/test_faces.py`: registry pins, unverified files rejected, NMS, analysis of a face-free photo, missing file.

## Phase 5 tests
- `tests/quality.test.ts`: relative scoring within a shot group (blinks, couple 3×, sharpness, scene groups, weights, no score for a group of one); wide group photos whose tiny faces had eyes read in the original count, faces too small to read do not.
- `engine/tests/test_quality.py`: sharpness, exposure and noise metrics; a non-face box reports no eyes; small faces are read from the full-resolution original (`eye_px` in original pixels) while large ones stay on the analysis copy.

## Headless run report
`scripts/run-report.mjs` runs the built app on one folder (models, scan, faces, grouping) and writes `report.md`/`report.json` to `PIXVANI_USERDATA/report`: counts, ms/photo per stage, faces-per-photo histogram, groups (review first) with member paths, largest people clusters, warnings. Re-running on the same source resumes.
```bash
PIXVANI_SOURCE=<folder> PIXVANI_USERDATA=<scratch dir> PIXVANI_MODEL_SOURCE=~/.cache/pixvani-test-models npx electron scripts/run-report.mjs
```
