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

### Phase 5 (in progress): quality measurements
- MediaPipe Face Landmarker (Apache-2.0, pinned, SHA-verified) added to the model registry for eye state. It won the comparison with AUC 0.83 on 235 hand-labelled real faces.
- New engine request `analyze_quality`: per-photo sharpness (sharpest tiles and whole frame), brightness, clipping and noise; per-face sharpness, exposure, blink, look-down and smile.
- Migration 006 (`image_quality` table plus face metric columns) and a resumable "Quality metrics" processing stage between faces and grouping.
- Scoring will compare shots only within their shot group. One closed eye in a group photo lowers its rank against its own alternatives and never removes a unique photo.
- Relative quality scoring (`analysis/quality.ts`):
  - Shots are compared only within their shot group.
  - Eyes count 3× for the bride and groom; background faces are ignored.
  - Eye penalty is relative to the group's best shot.
  - Ties share a rank.
  - Every point lost has a reason.
- Selections: quality chip on every photo in similar groups (★ best, eye-off = more closed eyes than the best shot) and quality details with reasons.
- Settings: weight presets (Balanced, Portraits, Technical) and sliders for the five measured aspects. These replace the static placeholder list, which named aspects that are not measured.
- Real folder: 98 groups scored; spread within a group 0–59 points.
- Venue/décor (scene) groups checked by eye in both folders: picks are fine, scoring unchanged.
- Eyes of small faces (under 64 px in the analysis copy, e.g. wide group photos) are read from the full-resolution original. Migration 007 adds `faces.eye_px` and re-measures affected photos; the scorer trusts eyes from 48 px. 40-person group photos are now scored on closed eyes instead of as "scene"; false "closed" readings on small faces fell by more than half.
- `quality-pairs.mjs score` finds labelled pairs by their photos, so labels survive re-grouping (group ids change).
- Scoring adds smiles, "face turned away or hidden", the softest face, and coverage/confidence per score. New weights "Facing the camera" and "Smiles" (presets updated; saved weights get defaults for new aspects). Label agreement 72% → 77%.
- Ritual profile: when most people look down across a group's shots, downcast gazes are not counted as closed eyes and smiles are ignored (user decision).
- Settings: 'Group photos' preset and weights shown as percentages.
- Ritual exception removed again (user decision): looking down counts as closed eyes everywhere.
- Partly covered faces (low detection confidence) lower a shot's rank against its group; slider renamed "Faces visible & facing camera".
- Reference photos ("Who's who"): optional photos of the bride, groom and family label matching people automatically (migration 008, engine `reference_face`, `references.*` IPC, card in the New Project wizard and the People panel). User labels always win. Ambiguous photos (two large faces, or a face already added under another role) are refused.
- Composition checked on real groups (tilt, head room, faces cut by the frame): no reliable signal, no metric. Phase 5 complete.

### Phase 6 (in progress): selection
- Selection modes Strict / Balanced / Conservative / Manual, computed live from groups and quality scores. Unique photos are always kept; uncertain groups keep every shot and are flagged; every decision has a reason.
- Keep / Leave out on any photo (migration 009 `selection_overrides`), per-photo reasons in details, a Selection card with mode and counts in Selections, and the "Best photo selection" step in Processing.
- Ties and close calls (within 3 points) are flagged for review; the shot stays left out (user decision).
- Phase 6 complete.

### Phase 7: review workspace
- Selections → All photos: a virtualised grid of every photo (only visible rows are drawn) with kept / left-out / to-check / favourite marks and filters.
- Keyboard culling: ← → ↑ ↓, P keep, X leave out, A automatic, F favourite, Space full-size preview (original JPEG/PNG/WebP via `pixvani-media://orig/<id>`, read-only; RAW/HEIC from the thumbnail), C compare (1 / 2 / 3 keep left / right / both), Esc, ⌘Z undo, ⇧⌘Z redo (200 steps).
- Migration 010 `favourites`. Help shortcuts updated.

### Phase 8: export & reports
- Exports & Reports page (replaces the Reports placeholder). Kept originals are copied into "<project> – Pixvani selection" inside the destination, keeping source subfolders (prefixed by the source folder's name when there are several sources).
- Each copy is hashed while written, read back and hashed again, then renamed into place, with its modification time kept. Nothing is overwritten: identical files are skipped and clashes get "(2)".
- Resumable: per-photo progress (migration 011). Pause, cancel, recovery after a crash, and disconnect detection for both source and destination. Failed photos are retried on resume. One export runs at a time.
- Reports `Pixvani report.html` and `Pixvani report.csv` list every photo with its decision, reason, group, score, export result and SHA-256. Spreadsheet formulas in the CSV are neutralised.
- Fix (Phase 6): a RAW file now follows its JPEG twin's decision. RAWs with a JPEG twin are never grouped, so every one had been kept as "unique" (48 of 118 pairs in 10060220 were kept against a left-out JPEG). The user's own choice for the RAW still wins.

### Phase 9: optimisation & reliability
- `npm run bench` (`scripts/benchmark.mjs`): times grouping, person clustering and moments on wedding-like synthetic projects (1.5k / 10k / 30k photos) and, given a user-data folder, on a real processed project.
- Person clustering 2.3× faster (contiguous centroid matrix, unrolled dot product); identical clusters on both real projects (0 of 21,953 faces differ).
- Fix: a project with several sources now pauses as "disconnected" when any source drive goes away mid-batch. Before, only the first source was checked, so photos of an unplugged second card were marked failed and the run finished.

### Phase 10: production
- Licence review (docs/LICENCES.md): pillow-heif removed because libheif links the GPL x265 encoder. HEIC/HEIF is now decoded by macOS ImageIO through ctypes (`imageio_mac.py`), already upright, with EXIF date, camera and orientation.
- Security review (docs/SECURITY_REVIEW.md): the media protocol's containment check now compares with the real root folder (it was a no-op).
- Accessibility: `scripts/a11y-audit.mjs` checks every page in light and dark mode (unnamed controls, unlabelled fields, images without alt, mouse-only targets, WCAG AA text contrast): 132 issues → 0. Fields and switches named; project rows usable by keyboard; muted, status and dark-mode accent colours darkened or brightened to ≥ 4.5:1.
- Packaging for macOS arm64: bundled relocatable Python engine runtime (`npm run engine:runtime`), `npm run package` → DMG and zip with hardened runtime, Electron fuses and third-party notices. Signed locally only.
