# Changelog

## Phase 4 — 2026-12-04
- Face detection (YuNet, tiled), face embeddings (SFace), scene embeddings (DINOv2), verified model installer.
- Face- and scene-aware similar-shot grouping (TC3/TC4/TC6), anonymous person clusters with optional labels.
- Selections: face overlays, merge/split groups, People panel; Clear facial data.

## 0.3.0 — 2026-12-04
- Phase 3: SHA-256 / perceptual fingerprints, exact / visually-identical / similar-shot grouping with anti-chaining, locked manual decisions, Selections review workspace, sensitivity setting.

## 0.2.0 — 2026-12-04
- Phase 2: photo discovery, EXIF metadata, thumbnail cache, resumable scan jobs, crash recovery, drive-disconnect handling, AI Processing workspace, RAW/HEIC decoding.

## 0.1.0 — 2026-12-04
- Phase 1 foundation: Electron app shell, dashboard, new-project wizard, projects, settings, help; SQLite storage; secure IPC; Python engine worker; tests.

### Moments (Phase 4 follow-up)
- New Moments layer above shot groups: consecutive photos of one scene (scene cosine ≥ 0.80, gaps ≤ 90 s, span ≤ 5 min), e.g. one ritual step. Migration 005, `moments.list` IPC, Moments view in Selections with colour-coded shot groups.
- Shot groups still split on every change of main faces, so each new set of people joining the couple keeps its own group and best shot; moments only collect them for review.
- Real folder 10060220: 43 moments covering 314 photos (largest 22, typically 5–7 shot groups each).
