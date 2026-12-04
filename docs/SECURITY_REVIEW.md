# Security review (Phase 10, 2026-12-04)

Scope: Electron main process, preload/IPC, custom protocol, renderer, Python engine, model downloads, exports.

| Area | Finding | Status |
|---|---|---|
| Renderer isolation | `contextIsolation`, `sandbox`, `webSecurity` on; `nodeIntegration` off; no `remote`. | OK |
| Navigation / windows | `will-navigate` only allows the app's own `out/renderer` (or the dev server); new windows denied; only `https:` links open in the system browser. | OK |
| CSP | `default-src 'self'; script-src 'self'` (no inline or eval) via `onHeadersReceived`. Checked that it applies to `file://` pages in Electron 45 (`eval` blocked). | OK |
| Permissions | All permission requests (camera, notifications, …) denied. | OK |
| IPC | 67 handlers. Each checks the sender frame is the app's own page and validates every argument with zod. Folder access is limited to folders the user picked (`AuthorizedRoots`); reference photos only from the app's own picker. | OK |
| `pixvani-media://` protocol | Fixed: the containment check compared a file with its own folder, so it always passed. It now compares with the real root (media, thumbs, refs). Each route was already limited by strict patterns (numeric ids, `*.jpg`), so this was defence in depth, not an open path. `orig/<id>` serves only paths stored in the DB, JPEG/PNG/WebP only, read-only. | Fixed |
| Processes | The engine is spawned with argv (no shell); the protocol is JSON over stdio. | OK |
| Model downloads | Pinned https URLs; SHA-256 verified before install; a model counts as installed only if its hash matches. | OK |
| Files | Sources are opened read-only; exports never overwrite and are verified by SHA-256; reports are HTML-escaped and the CSV guards against formulas. | OK |
| Data | Everything stays local. Face data can be cleared (Settings); removing a project deletes its thumbnails and reference crops. | OK |

For packaging (next step): Electron fuses (`RunAsNode` off, `EnableNodeOptionsEnvironmentVariable` off,
`EnableNodeCliInspectArguments` off, `OnlyLoadAppFromAsar` on, ASAR integrity on), hardened runtime, code signing and
notarisation.
