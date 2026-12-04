# Pixvani — Session Handoff (Phase 5 in progress)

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
- **Phase 5 (quality) is in progress.** Done:
  - Eye-state model compared on 235 hand-labelled real faces: MediaPipe Face Landmarker AUC 0.83. User approved it; Apache-2.0, confirmed in Google's model cards.
  - Engine `analyze_quality` and the "Quality metrics" processing stage. Migration 006 stores per-photo and per-face measurements.
  - Relative scoring in `apps/desktop/electron/analysis/quality.ts`: within a shot group only, couple counts 3×, background faces ignored, eye penalty relative to the group's best shot.
  - Quality chips in Selections (★ = best, eye-off = more closed eyes than the best shot), reasons in photo details, weight presets and sliders in Settings.
- **Next for Phase 5:**
  1. User validation: compare tool is built: `scripts/quality-pairs.mjs` (`export` writes a self-contained labelling page with 60 pairs from shot groups, spread over score gaps; `score` reports agreement and lists disagreements with reasons; optional weights JSON for tuning). Result (10060220, 60 pairs, 2026-12-04): user said "same" on 30; on the other 30 the scorer agreed 22/28 = 79% (2 scorer ties). Weight sweep changed it by ±1 pair only (eyes 0.5: 81%, eyes 0.5 + face 1.5: 82%); eyes 0 drops to 63%, so the eye signal is real. Defaults kept: 28 pairs cannot justify a change. Misses: 4 of 6 are a closed-eye penalty the user overrode (expression/moment beats a blink); re-check with a second labelling round on 10160220 before tuning. The page embeds photos: keep it outside the repo.
  2. Run the second real folder `~/Downloads/DCIM/10160220` (1,555 files, 33 GB): done 2026-12-04: 24.5 min, 0 unreadable, 19,143 faces, 338 shot groups (1,371 photos), 138 needed review (41%). **Fixed 2026-12-04:** 134 of them were "face uncertain" only because crowd tolerance was used, which a crowded wedding needs in almost every group. Crowd matches are now uncertain only when an unmatched clear face is ≥ `CROWD_LEAD_UNCERTAIN` (0.8) of the photo's largest face (`faces.ts`, `unmatchedLead`). Review: 10160220 41% → 12%, 10060220 24% → 11%; the groups themselves are unchanged. Checked by eye: mid-size unmatched faces were background guests. **Stage group photos fixed 2026-12-04:** in wide shots, small faces of *different* guests clear the plain match threshold (0.3–0.5), so new guests with the couple were merged. A crowd-size match (≥ 8 faces) now needs ≥ `CROWD_STRONG_SHARE` (0.65) of faces matched at ≥ 0.6 similarity, unless the frames are ≤ 10 s apart (bursts, where people bow/turn). Measured: different stage groups 0.19–0.50, real crowd bursts 0.76–0.95. 10160220: 338 → 349 groups, review 12% → 9%; 23 old groups changed, all checked splits were different guest sets or scenes. 10060220: 2 wrong pairs ungrouped.
  3. Venue/décor profile check: scene groups use overall sharpness and exposure; verify on mandapam, flex banner and entrance shots.
- **Then Phase 6 (selection):** pick the best per *shot group*, never per moment. Every new set of people with the couple keeps its own best shot (user rule). Unique photos are always kept. A blink only lowers rank. The user wants to keep more than one shot of a group sometimes ("keep both" in the pair labels): Phase 6 must allow several keepers per group (manual, and possibly automatic when shots differ in expression or gesture).
- The spec is "Pixvani Master Development Specification v3.0" (summary: [PRODUCT_SPEC.md](PRODUCT_SPEC.md)). No fake results, no source modification, everything local, commercial licences only.
- Pushed to `theprashanth/Pixvani` up to e3ff512 only. Later commits are local. **Push only when the user asks.**

## How to run
```bash
npm install
npm run engine:setup        # engine/.venv (numpy, opencv, pillow, rawpy, pillow-heif, onnxruntime, mediapipe)
npm run dev                 # or: npm run build && npm start
npm test                    # 60 TS tests; installs models into ~/.cache/pixvani-test-models on first run (internet once)
npm run test:engine         # 22 Python tests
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
| Schema | `database/migrations/00N_*.sql` + `index.ts` (append-only; next is `007`) |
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
  - Looking down during a ritual is not penalised on its own.
- **Never delete or modify originals.** Exports copy and verify.

## Known issues / follow-ups
- **Two OpenCV wheels in the venv:** `mediapipe` 1.3.0 pulls in `opencv-contrib-python` next to `opencv-python-headless`. Same version, works, but clean up before packaging (Phase 10).
- MediaPipe misses ~1/3 of closed or downcast eyes at the lenient threshold. Adding `eyeLookDown` and head pitch is a possible second signal, not done yet.
- A frontal-looking balloon pattern forms one 8-photo cluster in People (left visible).
- 62 of 98 similar groups in 10060220 have only 2 photos, because main-face sets fluctuate during rituals. Moments cover this for review.
- The Settings weight sliders were not visually captured: the screenshot script timed out on scrolling. They render, and the presets were seen in a screenshot.
- Thumbnail cache has no size limit. Undo in Selections is one step (full history is Phase 7).Round 2 (full-res + face crops, 2026-12-04): 28 of 60 answers changed vs round 1. Picks: 31 decisive, 15 same, **14 keep both** (score gaps up to 59). Agreement 21/29 = 72% (round 1: 79%). No weight or eye-size threshold (EYE_MIN_PX 24–80 tested) moves it by more than ±2 pairs, so defaults are kept. Disagreements are mostly the user preferring a moment over a measured defect (e.g. group 344: crowd of ~20 faces at 25–46 px; half-closed readings coincide with look_down 0.5–0.7). Conclusion: the score is a fair tie-breaker, not a discard signal; Phase 6 must never drop a photo on score alone and should support several keepers per group.
