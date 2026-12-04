# Progress

## Phase 3 — Duplicate detection (2026-12-04) ✅

**Implemented**
- Engine fingerprints: SHA-256 (streamed, read-only, only for files whose size collides with another file), 64-bit DCT pHash, 64-bit dHash, 16×16 pixel signature — computed from the oriented thumbnail.
- Grouping (`apps/desktop/electron/analysis/duplicates.ts`, pure & deterministic):
  - *Exact*: identical SHA-256; kept copy = earliest capture, then shortest path.
  - *Visually identical*: re-encoded/resized/metadata-stripped copies (pHash ≤ 2, dHash ≤ 3, pixel MAD ≤ 3), complete linkage; kept copy = highest resolution, then largest file.
  - *Similar shots*: candidates only from capture-time neighbours, filename neighbours and 6-band multi-index hashing (no all-pairs); complete-linkage split to prevent chaining; shots > 30 min apart need stronger evidence; confidence from max intra-group distance, time span and size; non-high groups flagged *needs review*.
  - Exact copies inside a similar setup stay attached to their original; RAW files with a JPEG companion travel with the JPEG.
- Manual decisions are locked (`manual = 1`) and never overwritten by re-analysis: change kept photo, "Looks right", "Not duplicates", remove a photo from a group, reset my edits, undo of the last action.
- Pipeline stages `fingerprints` → `grouping` (checkpointed, pausable); projects move to *In Review*; rescanning a finished project starts from discovery.
- Selections workspace: category filters with counts, unique-photo count, sensitivity (conservative / balanced / aggressive) with "Re-run grouping", group cards with grouping-confidence badge (kept separate from quality), kept copy / preview pick, copy badges, photo details panel.

**Tests executed:** `npm test` 29/29 — 10 algorithm tests (TC1 exact, TC2/TC3 separate setups, TC6 time-distant shots, TC7 unique, anti-chaining for identical & similar, sensitivity, 20k photos < 3 s) and a real-engine integration test (10 byte-identical copies → 1 group with original kept; re-encoded copy → identical with full-res kept; repeated setup grouped without pulling in unique photos; manual choice survives re-grouping). `npm run test:engine` 13/13. Real app: 400 distinct scenes + 6 exact copies + 2 re-encodes → exactly 3 exact and 2 identical groups, 0 false similar groups; grouping 408 photos took 13 ms.

**Known limitations**
- Perceptual hashes see overall appearance, not people. A drifting sequence of one setup may be split conservatively (and flagged), and different people in the same pose/background could in principle look similar — face-aware grouping (Phase 4) addresses both. Similar groups are labelled preliminary in the UI.
- The "preview pick" in similar groups is the most typical photo, not the best one; quality-based selection arrives in Phases 5–6.
- Cross-camera shots with unsynchronised clocks are only matched when visually very close (pHash ≤ 5) or adjacent by filename.
- Undo covers the last action only; full undo/redo history is Phase 7.
- Grouping runs on the main process thread (13 ms for 408 photos, ~1 s estimated for 20k); move to a worker if large projects show UI stalls.


## Phase 2 — Native storage integration (2026-12-04) ✅

**Implemented**
- Discovery: recursive walk of each source into the `images` table (batched transactions), skipping the destination, hidden/system files and symlink loops. Rescans detect changed files (size/mtime → re-processed) and removed files (marked *missing*, never deleted from history).
- Metadata & thumbnails in the Python engine (thread pool): capture time, camera make/model, orientation, oriented dimensions; 512 px JPEG thumbnails with EXIF orientation applied, JPEG draft decoding (never full-res in RAM), RAW via embedded preview (rawpy), HEIC/HEIF (pillow-heif). Thumbnails go to `userData/thumbs/<project>/` via temp file + atomic rename; nothing is written to source drives.
- RAW+JPEG companion linking (`companion_key`), counted per project.
- Processing manager: one job at a time; pause / resume / cancel / retry failed; every batch committed as a checkpoint; persisted activity log; real progress (indeterminate during discovery, rolling-window speed, ETA only after 72+ photos).
- Restart recovery: jobs left running are marked paused on launch, with a notification.
- Drive disconnection: detected via volume watcher, inaccessible source, or a batch of all-missing files → safe pause, status *Source Disconnected*. Resume re-checks every source and spot-checks 20 previously scanned files so a different drive at the same path is refused.
- UI: AI Processing workspace (live preview, stage stepper with future stages marked by phase, metrics, scanned-photo grid, errors view, activity log), live dashboard processing card, cover thumbnails, Start/Resume from projects and menus, wizard ends with "Create Project & Scan Photos", thumbnail cache size/clear in Settings, sidebar shows *AI Engine Processing*.

**Tests executed:** `npm test` 18/18 (incl. 4 integration tests running the real Python engine: full scan with source-hash unchanged, pause + simulated crash + resume, disconnect mid-scan + refused resume + reconnect, rescan with removed file); `npm run test:engine` 9/9; typecheck clean. Real app: scanned 400 generated 6 MP JPEGs (~63 photos/s on M4), app killed mid-scan, relaunched → recovered as paused, resumed to 400/400.

**Known limitations**
- After a completed scan the project status returns to *Not Started* (meaning AI analysis not started); a distinct "Scanned" state may be added with Phase 3.
- Speed was measured on synthetic JPEGs only; real 24–45 MP camera files and RAW will be slower — benchmark pending (Phase 9).
- RAW dimensions come from the sensor size; EXIF from some RAW previews may be incomplete.
- Thumbnail cache has no size limit yet.


## Phase 1 — Application foundation (2026-12-04) ✅

**Implemented**
- Electron 45 desktop app (hidden-inset macOS title bar, 1024px+ responsive), secure preload bridge, strict CSP.
- Design tokens (light + dark) per spec, Inter font, collapsible sidebar, header with theme toggle, real notifications and profile menu.
- Dashboard: hero (licence-free generated background; user can set their own photo or hide it), five stat cards from real DB queries, recent projects with action menu, quick actions, honest processing card, connected storage (live hot-plug detection via `/Volumes`).
- New Project wizard (4 steps): details, multi-source folders with real recursive counting (formats, size, unsupported files; symlink-loop safe; skips AppleDouble `._` files), destination validation (writable, free space, source/destination separation, existing items), AI preferences. Projects persist.
- Projects page (list, details, archive, rename, remove-records-only, open folders), Settings (theme, defaults, engine status/capabilities, paths, about), Help page. Unbuilt modules show clear "arrives in Phase N" / "Coming Soon" states.
- SQLite schema v1 (projects, sources, images, decisions, jobs, exports, models, prefs, notifications) with migrations + WAL.
- Python engine worker with validated JSON protocol, capability detection, supervision and restart.

**Tests executed:** `npm test` 14/14 passed; `npm run test:engine` 6/6 passed; `npm run typecheck` clean; production build launched and dashboard/settings captured in light & dark.

**Known limitations**
- No image analysis yet: files are counted, not imported into `images`; "Resume Processing" / "Export" are disabled with a phase hint.
- Engine *Ready* currently means core libraries present; no models are required until Phase 3/4.
- Recent-project thumbnails are placeholders until thumbnails exist (Phase 2).
- Drive type detection uses `diskutil`; macOS only for now.
- Not packaged/signed yet; runs from source.

**Next:** Phase 2 — file discovery into the DB, EXIF metadata, thumbnail cache, scan jobs with checkpoints and disconnect handling.

## Phase 4 — Face- and person-aware grouping (2026-12-04)
**Model comparison:** done on 110 public-domain/CC photos (no wedding sample available). Chosen: YuNet with tiling, SFace and DINOv2 ViT-S/14, all on CPU. Full numbers in AI_MODELS.md.

**Implemented**
- Engine: `analyze_faces` handler (decodes the original read-only, 1600 px; YuNet on the full image plus a 2× tiled pass with NMS; SFace 128-D embeddings; pose; DINOv2 384-D scene embedding). Models load once per thread. `engine/models.json` registry with SHA-256 verification; `REQUIRED_MODELS` filled in.
- Migration 004: `faces`, `person_clusters` (anonymous, optional labels bride/groom/family/friend/relative), plus `images.face_status/face_count/image_embedding`. A changed file resets `face_status`.
- Pipeline: new `faces` stage (checkpointed, pausable) between fingerprints and grouping, then person clustering. If models are missing, the stage is skipped with a warning and nothing is guessed.
- Grouping (`analysis/faces.ts`, `duplicates.ts`): face-set match (Hungarian assignment, cosine ≥ 0.30). Every significant face must reappear; one occluded/turned/edge face is tolerated; position-only matching works only for weak faces. Scene similarity < 0.70 means a different moment. Same people with scene ≥ 0.85 relaxes pHash by 6, which fixes the drifting-burst split. All checks also apply inside complete linkage (anti-chaining). Manual locks unchanged.
- UI: Settings model install (progress, licences, sizes) and "Clear facial data"; Processing stepper with Faces stage; Selections face boxes, per-photo face counts, People panel with optional labels, "Same N people" / "Face check uncertain" badges, merge groups, split selected photos into a new group, per-project clear.

**Tests executed:** `npm test` 42/42 (incl. TC3, TC4, TC6, drifting burst, bride-and-groom anti-chaining, repository merge/split/clear, and the real-engine pipeline with real models); `npm run test:engine` 18/18; `npm run typecheck` clean. Real app verified with `scripts/capture-ui.mjs`: model install, a full run on 126 public-domain photos, and the Selections/Processing/Settings screens.

**Known limitations**
- Face tests use synthetic embeddings calibrated to the measured SFace distributions; no real wedding photos have been tested yet (Phase 9 should re-measure).
- Profiles and blurred faces no longer form catch-all clusters (only identifiable faces are clustered). Crowd bursts tolerate 15% of faces drifting out of frame when the scene matches. A frontal-looking pattern in a burst can still form a cluster.
- Person clustering is leader clustering (fast, order-dependent); labels survive re-clustering by majority vote.
- Grouping and person clustering run in a worker thread (`analysis/runner.ts`, built `groupingWorker.js`); unit tests use the same code in-process.

**Next:** Phase 5 — quality analysis (eye openness, sharpness, expression).

## Phase 5 — Quality scoring (2026-12-04) ✅
**Model comparison:** MediaPipe Face Landmarker for eye state (AUC 0.83 on 235 hand-labelled real faces, Apache-2.0), user-approved.

**Implemented**
- Engine `analyze_quality`: per-photo sharpness, brightness, clipping, noise. Per face: sharpness, exposure, blink, look-down, smile. Eyes of small faces are read from the full-resolution original (migrations 006, 007).
- Relative scoring within a shot group (`analysis/quality.ts`): couple ×3, background faces ignored. Covers closed eyes (looking down counts, user decision), faces turned away or hidden, partly covered faces, smiles, face and worst-face sharpness, scene sharpness, exposure and noise. Each score carries coverage and confidence, and every lost point has a reason.
- Weights: presets Balanced / Portraits / Group photos / Technical, sliders shown as percentages.
- Reference photos ("Who's who", migration 008): the bride, groom and family are labelled from user-supplied photos, and user labels win.
- Selections: quality chips, reasons, coverage, People panel with Who's who.

**Validation:** 60 pair labels on 10060220 give 77% agreement. Venue groups, small faces, occlusion, motion blur, composition and reference matching were all checked by eye on both real folders (details in AI_MODELS.md).

**Tests executed:** `npm test` 74/74, `npm run test:engine` 24/24, typecheck and lint clean.

**Known limitations:** the score is a tie-breaker, not a discard signal (users often prefer a moment over a measured defect). Motion blur and composition have no separate measurement; neither separated good from bad shots in real groups. Agreement is measured on one folder only.

**Next:** Phase 6 — selection.

## Phase 6 — Selection (2026-12-04) ✅
**Implemented**
- `analysis/selection.ts` (pure): decisions computed live from groups, quality scores and the project's mode, so they never go stale after merges, splits, regrouping or weight changes. Only the user's keep / leave-out choices are stored (migration 009 `selection_overrides`).
- Rules: unique photos are always kept; for exact and identical duplicates, the best copy is kept. For similar shots, the best per shot group is kept. Uncertain groups keep every shot and are flagged. Ties and close calls (within 3 points) are flagged (user decision), as are picks where eyes could not be read.
- Modes: Strict (default); Balanced and Conservative add up to 2 visibly different alternatives within 15 points, and Conservative also keeps every shot of medium-confidence groups; in Manual, grouped photos wait for the user.
- Every decision carries a reason. UI: a Selection card (mode, counts, clear my choices), kept/left-out marks and Keep / Leave out on each photo, a decision panel with an Automatic button, and the Processing step.

**Validation:** 10060220: Strict keeps 294/434, with 60 to check. In labelled pairs where exactly one shot is kept, it is the user's choice 10/16. "Keep both" can't be predicted from any measurement (AI_MODELS.md). 10160220: Strict keeps 677/1,555.

**Tests executed:** `npm test` 81/81 (7 selection), typecheck and lint clean. Real app captured (selection card, kept and left-out marks, uncertain group kept whole).

**Known limitations:** the details panel shows only on wide windows (≥ 1536 px) and was not captured. Close calls give a long review list on crowd-heavy folders (469 of 1,555). Export of the kept photos is Phase 8.

**Next:** Phase 7 — review workspace.

## Phase 7 — Review workspace (2026-12-04) ✅
**Implemented**
- `components/ReviewGrid.tsx`: All photos view in Selections. Virtualised grid (absolute tiles, only visible rows ±2 rendered), filters (all / kept / left out / to check / favourites) with counts, and the current photo's decision and reason.
- Full-size preview from the original (read-only protocol host `orig`, JPEG/PNG/WebP only; RAW/HEIC show the thumbnail and say so). Side-by-side compare with the next shot of the same group, picking with 1 / 2 / 3.
- Keyboard shortcuts as listed in Help, undo/redo of every keep / leave-out / favourite (optimistic, then refreshed from the main process). Migration 010 `favourites`; `selection.photos` / `selection.setFavourite` IPC.

**Validation:** real app on 10060220 (434 photos): grid, preview of the full-res original, and compare captured. The compare pick (1) stored keep/leave-out, and a favourite followed by ⌘Z left no favourite.

**Tests executed:** `npm test` 81/81 (review list and favourites in `tests/selection.test.ts`), typecheck and lint clean.

**Known limitations:** no zoom inside the preview. RAW files preview at thumbnail size (512 px). Undo history is per visit to the view. The wide-screen details panel of the Groups view is unchanged.

**Next:** Phase 8 — export & reports.

## Phase 8 — Export & reports (2026-12-04) ✅
**Implemented**
- `services/export.ts`: `ExportManager` (plan, start / resume, pause, cancel, progress events, crash recovery) and `copyVerified`, which hashes while writing, verifies by reading back, renames into place and never overwrites. Migration 011 `exports`, `export_items`; `exports.*` IPC.
- `services/reports.ts`: HTML (self-contained, filterable, text only) and CSV (BOM, formula-safe) reports of every photo, written beside the copies.
- `pages/Exports.tsx`: plan (count, size, folder, free space, problems), live progress with pause and cancel, resume of an unfinished export, history with Folder / Report / CSV.
- Selection fix: a RAW follows its JPEG twin.

**Validation:** real export of 246 photos (6.61 GB) with pause and resume; copies verified independently (SHA-256, mtime); reports checked.

**Tests executed:** `npm test` 86/86 (`tests/export.test.ts`: verified copy, no overwrite, skip identical, suffix, path safety, a missing original then resume, reports, CSV formula guard; RAW twin test in `tests/selection.test.ts`). Typecheck and lint clean.

**Known limitations:** XMP sidecars are not exported. One export runs at a time. A cancelled export keeps the copies made so far (nothing is ever deleted).

**Next:** Phase 9 — optimisation & reliability.

## Phase 9 — Optimisation & reliability (2026-12-04) ✅
**Benchmark** (`npm run bench`, Apple silicon, synthetic wedding data: bursts of 1–8 shots, ~6 faces per photo, one new guest per 8 photos):

| Photos | Faces | Grouping | Person clustering (before → after) | Moments | Heap |
|---|---|---|---|---|---|
| 1,500 | 8.5k | 52 ms | 262 → 140 ms | 11 ms | < 40 MB |
| 10,000 | 57k | 0.3 s | 11.7 → 5.1 s | 60 ms | < 140 MB |
| 30,000 | 174k | 1.2 s | ≈ 110 → 47 s | 0.18 s | < 290 MB |

Real project 10160220 (1,456 photos, 19,143 faces, 251 person clusters): grouping 0.3 s, clustering 0.15 s, selection 0.08 s. For comparison the per-photo engine stages are faces 627 ms, quality ≈ 380 ms, metadata 88 ms, fingerprints 9 ms, so a 30k-photo project spends hours in the engine and under a minute in these steps.

**Decisions**
- No ANN index. Grouping already looks only at time-window neighbours and multi-index hash candidates (near-linear). Person clustering is O(faces × people) and is the only super-linear step; at the clustering threshold (cosine 0.4) LSH needs ~100 tables for 90 % recall, and it would change results. The exact scan was made 2.3× faster instead, with identical output on both real projects.
- Memory: these steps peak under 300 MB heap at 30k photos; engine batches are already bounded. No extra limits needed.

**Reliability fix:** with several sources, a batch with missing files now checks every source; any unreachable one pauses the run as "disconnected" (progress kept) instead of marking those photos failed. Before, only the first source was checked.

**Tests executed:** `npm test` 87/87, including a new real-engine test that unplugs the second of two sources mid-run (it fails on the old code: the run finished and card 2's photos were marked failed). Typecheck clean.

**Next:** Phase 10 — production.

## Phase 10 — Production (2026-12-04) ✅
**Done**
- Licence review: docs/LICENCES.md. Blocker found and fixed: pillow-heif links libheif to libx265 (GPL-2.0). HEIC/HEIF now goes through macOS ImageIO (`engine/pixvani_engine/imageio_mac.py`, ctypes, no new package): thumbnails, face/quality loading, EXIF date/camera/orientation. pillow-heif was removed from requirements.
- Security review: docs/SECURITY_REVIEW.md. Fixed the media protocol's no-op containment check. CSP was confirmed active on `file://`.
- Accessibility: `scripts/a11y-audit.mjs` (every page, light + dark): 132 → 0 issues. Labels for fields and switches, keyboard-usable project rows (`lib/a11y.ts`), colour tokens meet WCAG AA.

**Tests executed:** `npm test` 87/87; `npm run test:engine` 26/26 (new: HEIC metadata, upright thumbnail, analysis loader, missing file; sources unchanged). Typecheck clean.

- Packaging (macOS arm64): `npm run engine:runtime` builds a relocatable CPython 3.13.18 (python-build-standalone, pinned URL + SHA-256) with the engine requirements, trimmed, and fails if a GPL x265 library appears. `npm run package` builds, writes `THIRD_PARTY_NOTICES.txt` (34 components, `scripts/gen-notices.mjs`) and runs electron-builder (`electron-builder.yml`): DMG + zip, hardened runtime, Electron fuses (no RunAsNode, NODE_OPTIONS or --inspect; only the integrity-checked app.asar). The engine and its Python live in `Contents/Resources/engine` and are found through `process.resourcesPath`; the user's PYTHONPATH/PYTHONHOME are ignored.
- Signing: local only (Apple Development certificate from the keychain). No Developer ID or notarisation, by the owner's decision: the app runs only on the owner's Mac.

**Packaged smoke test:** signature valid; fuses read back as set; the bundled engine reports Python 3.13.18, HEIC via ImageIO, RAW, ONNX, all four models; the app launched with a fresh profile, spawned the bundled engine and created its database; no errors. DMG 266 MB, zip 258 MB.

**Not done:** app icon (Electron default); third-party notices are in the bundle but not yet linked from Help → About.

## Moments layer (done)
Moments (time + scene) group ritual steps; shot groups inside stay per set of people (user rule: every new group of people with the couple is kept, pick best per set). Phase 6 will choose the best shot per shot group, not per moment.
