# Progress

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
