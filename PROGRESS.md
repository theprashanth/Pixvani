# Progress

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
