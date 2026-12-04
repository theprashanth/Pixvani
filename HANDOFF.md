# Pixvani — Session Handoff (Phase 5 mostly done)

_Last updated: 2026-12-04. Read this first when continuing in a new session._

## Where we are
- **Phases 1–4 are complete** and committed on `main`. Per-phase details: [PROGRESS.md](PROGRESS.md). Model choices and measurements: [AI_MODELS.md](AI_MODELS.md).
  1. Foundation: Electron app, SQLite, secure IPC, Python engine worker.
  2. Storage: discovery, EXIF, thumbnails, checkpointed/pausable jobs, disconnect recovery.
  3. Duplicates: SHA-256 + pHash/dHash/pixel signature, exact / visually identical / similar-shot groups, anti-chaining, locked manual decisions.
  4. Faces & grouping:
     - Models: YuNet (detection), SFace (face embeddings), DINOv2-S (scene embeddings).
     - Face-set matching, so different families are never merged just because the couple appears in both.
     - People panel, merge and split, RAW twins, bursts.
     - **Moments** layer: time + scene, e.g. one ritual step.
- **Phase 5 (quality) is done.** Motion blur and composition were checked on real groups: no metric for either (see AI_MODELS.md). Done:
  - **Reference photos ("Who's who")**: wizard + People panel; matched clusters get bride/groom/family labels (threshold 0.5, checked by eye across both folders; see AI_MODELS.md). Code: `analysis/references.ts`, `database/repositories/references.ts`, migration 008, engine `reference_face`, `references.*` IPC, `components/WhoIsWho.tsx`. Crops live in `<userData>/refs/<project>/`, served as `pixvani-media://ref/...`; removed with the project or Clear facial data.
  - Eye-state model compared on 235 hand-labelled real faces: MediaPipe Face Landmarker AUC 0.83. User approved it; Apache-2.0, confirmed in Google's model cards.
  - Engine `analyze_quality` and the "Quality metrics" processing stage. Migration 006 stores per-photo and per-face measurements.
  - Relative scoring in `apps/desktop/electron/analysis/quality.ts`: within a shot group only, couple counts 3×, background faces ignored, eye penalty relative to the group's best shot.
  - Quality chips in Selections (★ = best, eye-off = more closed eyes than the best shot), reasons in photo details, weight presets and sliders in Settings.
  - **User validation** with `scripts/quality-pairs.mjs` (`export` → labelling page of 60 pairs from shot groups: full-res originals via file:// + enlarged main-face crops; keys 1/2 better, 0 same, 3 keep both. `score` → agreement, disagreements with reasons, optional weights JSON). Labels are in `~/Downloads/labels.json` (round 1, thumbnails only, eyes hard to see) and `~/Downloads/labels-faces.json` (round 2, use this one).
    - Round 2 (10060220): 31 decisive, 15 same, **14 keep both** (score gaps up to 59). Agreement 21/29 = 72%. No weight or eye-size threshold moved it more than ±2 pairs; eyes = 0 is worse. **Defaults kept.**
    - Misses are mostly the user preferring a moment over a measured defect (e.g. group 344: ~20 faces at 25–46 px, where looking down reads as half-closed eyes).
    - Conclusion: the score is a fair tie-breaker, not a discard signal.
  - **Second real folder 10160220** (1,555 files, 35 GB, 99 RAW): 24.5 min, 0 unreadable, 19,143 faces (most photos 11+ faces).
  - **Review-rate fix:** crowd matches are "face uncertain" only when an unmatched clear face is ≥ `CROWD_LEAD_UNCERTAIN` (0.8) of the photo's largest face (`faces.ts`, `unmatchedLead`). Before, any crowd tolerance flagged the group.
  - **Stage group photos fix:** in wide shots, small faces of *different* guests clear the plain match threshold (0.3–0.5), so new guests with the couple were merged. A crowd-size match (≥ 8 faces) now needs ≥ `CROWD_STRONG_SHARE` (0.65) of faces matched at ≥ `CROWD_STRONG_SIM` (0.6), unless the frames are ≤ 10 s apart (`CROWD_BURST_MS` in `duplicates.ts`; bursts where people bow/turn). Measured: different stage groups 0.19–0.50, real bursts 0.76–0.95.
  - Result: 10160220 338 → 349 groups, review 41% → 9%; 10060220 review 24% → 11%. Every changed group checked by eye was a correct split.
  - **Venue/décor check (done):** 20 scene groups in both folders checked by eye. All are near-identical repeats with score gaps 0–4; no wrong pick. `P.sceneHalving` / exposure unchanged.
  - **Eyes from the original for small faces (done, migration 007):** wide group photos (~40 people, faces ~20 px in the 1600 px copy) were scored as "scene" with eyes ignored, and their eye readings were mostly noise. Faces under 64 px in the copy are now re-read from the full-res original (`FULLRES_BELOW_PX` in `quality/analyze.py`); `faces.eye_px` stores the size the eye model saw; the scorer trusts eyes from `EYE_MIN_PX` = 48. False "closed" readings fell 750 → 308 on 10160220; ~50/60 of the remaining closed readings are right by eye. Best pick changed in 63/349 groups there, 0/96 in 10060220 (label agreement 72% → 71%). Quality stage ~0.38 s/photo (was ~0.24). Details: AI_MODELS.md.
  - Known weak spot: seated audience shots have many guests in a 0.43–0.6 "half-closed" band (lowered or sideways gaze). Fine as a tie-breaker; revisit if Phase 6 users complain.
  - **Ritual profile: tried, then reversed by the user** — downcast gazes count as closed eyes everywhere (keeps 77% agreement).
  - **Partly covered faces (done):** YuNet confidence 0.9 → 0.65 ramp per main face, 4 pts, under "Faces visible & facing camera". Details: AI_MODELS.md.
  - **Group photos preset** (user's proposed split) and weights shown as percentages in Settings.
  - **Pose, expression, worst face, coverage (done):** smiles count (5 pts/person), "face turned away or hidden" = eye-readable main face where MediaPipe finds no face (4 pts; yaw proxy rejected, it saturates at ~45° so three-quarter poses read as profiles), softest-face term, and `mainFaces`/`eyesRead`/`confidence` on every score. Weights "Facing the camera" (`pose`) and "Smiles" (`expression`). Label agreement 72% → 77%. Details: AI_MODELS.md.
- **Phase 6 (selection) is done:** `analysis/selection.ts` (pure, `tests/selection.test.ts`), `database/repositories/selection.ts`, migration 009, `selection.*` IPC, Selection card + Keep/Leave out in Selections. Numbers and the keep-both finding: AI_MODELS.md. Open: export of the kept list (Phase 8), keyboard review (Phase 7).
- **Phase 7 (review workspace) is done:** Selections → All photos (`components/ReviewGrid.tsx`), migration 010 favourites, original previews via `pixvani-media://orig/<id>`.
- **Phase 8 (export & reports) is done:** `services/export.ts`, `services/reports.ts`, `pages/Exports.tsx`, migration 011. RAW files follow their JPEG twin in selection (fix).
- **Phase 9 done:** `npm run bench`, faster person clustering (same results), multi-source disconnect fix. See PROGRESS.md.
- **Current state (2026-12-04, end of session):** Phase 10 work is in the working tree, **not committed yet** (last commit e5d7422 = Phase 9). Ask the user before committing. Uncommitted: imageio_mac.py + HEIC tests, a11y fixes + `scripts/a11y-audit.mjs` + `lib/a11y.ts`, colour tokens, media-protocol root check, docs/LICENCES.md, docs/SECURITY_REVIEW.md, packaging (`electron-builder.yml`, `build-config/`, `scripts/build-engine-runtime.sh`, `scripts/gen-notices.mjs`, engine root via `process.resourcesPath`, clean Python env), package.json scripts and devDeps (electron-builder, @electron/fuses), `.gitignore` += build/. `npm test` 87/87 and typecheck clean after all changes.
- **Fixed: quit crash** ("database is not open" dialog): on quit the DB closed before the engine exited, and the engine's status event wrote a notification. `before-quit` now detaches engine status listeners first; `notify` is best-effort (logged, never fatal). Verified on the rebuilt package: launch, quit → exits cleanly, no dialog. Optional follow-up: `app.requestSingleInstanceLock()`.
- **Phase 10 done (pending commit and the bug above):** licence review (HEIC via macOS ImageIO; pillow-heif removed for GPL x265), security review, accessibility audit at 0 issues, arm64 packaging (`npm run engine:runtime`, then `npm run package` → release/). Local signing only; no Developer ID (app is for the owner's Mac). Open: app icon, notices link in Help. See PROGRESS.md. Open items: XMP sidecars on export; the Groups details panel only at ≥ 1536 px.
- **Phase 6 rules (kept for reference):**
  - Pick the best per *shot group*, never per moment. Every new set of people with the couple keeps its own best shot (user rule). Unique photos are always kept.
  - Use the score to rank and break ties; **never drop a photo on score alone**. A blink only lowers rank.
  - Allow **several keepers per group** (user chose "keep both" on 14/60 pairs): manual in Selections; possibly automatic when shots differ in expression or gesture.
  - Copy selected originals to the destination folder (sources never modified).
- **Optional:** second labelling round on 10160220 to double the evidence before Phase 6 relies on the scores (`node scripts/quality-pairs.mjs export <userData> <out.html>`).
- **Zsh note:** `for p in "a b"; do set -- $p` does not split in zsh; pass paths explicitly (a run went to a wrong empty userData this way).
- **Scratch data is per session.** Previous runs lived in a session scratchpad and may be gone. To recreate them, re-run `scripts/run-report.mjs` for each folder into a new `PIXVANI_USERDATA` (about 25 min for 10160220; 10060220 is smaller). A re-run resumes pending stages.
- The spec is "Pixvani Master Development Specification v3.0" (summary: [PRODUCT_SPEC.md](PRODUCT_SPEC.md)). No fake results, no source modification, everything local, commercial licences only.
- `main` was pushed to `theprashanth/Pixvani` up to the Phase 5 handoff (a345b74). Later commits are local until the user asks to push. **Push only when the user asks.**

## How to run
```bash
npm install
npm run engine:setup        # engine/.venv (numpy, opencv, pillow, rawpy, pillow-heif, onnxruntime, mediapipe)
npm run dev                 # or: npm run build && npm start
npm test                    # 86 TS tests; installs models into ~/.cache/pixvani-test-models on first run (internet once)
npm run test:engine         # 23 Python tests
npm run typecheck
```
- **Rebuild before `npm test`:** the worker test uses `out/main/groupingWorker.js`.
- **Real-folder run (headless):**
  ```bash
  PIXVANI_SOURCE=~/Downloads/DCIM/10060220 PIXVANI_USERDATA=<scratch> PIXVANI_MODEL_SOURCE=~/.cache/pixvani-test-models npx electron scripts/run-report.mjs
  ```
  Writes `report.md`/`report.json` into `<scratch>/report`. Re-running resumes; it only runs pending stages.
- **Screenshots:**
  ```bash
  PIXVANI_USERDATA=<scratch> PIXVANI_SHOTS=<dir> PIXVANI_PAGES="Selections" npx electron scripts/capture-ui.mjs
  ```
  - `PIXVANI_EVAL` runs JS before the pages; `PIXVANI_AFTER` runs JS after each page opens (e.g. click the "Moments" filter).
  - Timing is occasionally flaky: a capture may show the Dashboard. Just re-run.
- Real photos live only in `~/Downloads/DCIM` (folders 10060220 and 10160220). **Never commit photos, crops or face data.**

## Code map
| Area | File(s) |
|---|---|
| Pipeline stages | `apps/desktop/electron/services/processing.ts`: discovery → metadata → fingerprints → faces → quality → grouping (+ moments) |
| Engine protocol | `engine/workers/main.py` (`extract_metadata`, `hash_images`, `analyze_faces`, `analyze_quality`) |
| Engine analysis | `engine/pixvani_engine/faces/analyze.py`, `engine/pixvani_engine/quality/analyze.py` |
| Model registry (pinned URL + SHA-256) | `engine/models.json`; installer `apps/desktop/electron/services/models.ts` |
| Grouping / faces / moments / quality (pure, unit-tested) | `apps/desktop/electron/analysis/{duplicates,faces,moments,quality}.ts`; worker thread via `runner.ts` / `groupingWorker.ts` |
| Repositories | `database/repositories/{groups,faces,moments,quality,preferences}.ts` (quality scores computed when groups are listed) |
| Schema | `database/migrations/00N_*.sql` + `index.ts` (append-only; next is `008`) |
| UI | `renderer/src/pages/Selections.tsx` (groups, moments, people, quality chips), `Settings.tsx` (models, weights), `Processing.tsx` |
| Docs to keep updated | PROGRESS.md, CHANGELOG.md, AI_MODELS.md, TESTING.md, DEVELOPMENT_ROADMAP.md, ARCHITECTURE.md, this file |

## Decisions already made (do not re-litigate)
- **Stack:** Electron + electron-vite + React 19 + Tailwind 4 + Zustand; `node:sqlite`; Python engine as a supervised child process.
- **Models:** YuNet + SFace + DINOv2-S (Phase 4) and MediaPipe Face Landmarker for eyes (Phase 5). InsightFace was rejected (non-commercial weights).
- **Grouping is conservative:**
  - Main-face sets must match.
  - A new person joining starts a new group.
  - Moments only collect groups for review and never merge them.
- **Quality scores are relative within a shot group.** Real data showed absolute sharpness tracks scene detail: décor scores highest, intentional silhouettes lowest. No absolute cut-offs.
- **Eyes:**
  - "Closed" includes downcast gazes, because they look closed to a client.
  - The eye penalty is relative to the group's best shot.
  - Looking down counts as closed eyes, rituals included (user decision 2026-12-04, reversing an earlier ritual exception). Only extra closed eyes versus the group's best shot cost points.
- **Never delete or modify originals.** Exports copy and verify.

## Known issues / follow-ups
- **Two OpenCV wheels in the venv:** `mediapipe` 1.3.0 pulls in `opencv-contrib-python` next to `opencv-python-headless`. Same version, works, but clean up before packaging (Phase 10).
- MediaPipe misses ~1/3 of closed or downcast eyes at the lenient threshold (measured on large faces). Adding `eyeLookDown` and head pitch is a possible second signal, not done yet.
- A frontal-looking balloon pattern forms one 8-photo cluster in People (left visible).
- 62 of 98 similar groups in 10060220 have only 2 photos, because main-face sets fluctuate during rituals. Moments cover this for review.
- The Settings weight sliders were not visually captured: the screenshot script timed out on scrolling. They render, and the presets were seen in a screenshot.
- Thumbnail cache has no size limit. Undo in Selections is one step (full history is Phase 7).
