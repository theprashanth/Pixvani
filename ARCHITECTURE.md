# Architecture

```
apps/desktop/electron/   Electron main process (TypeScript, ESM)
  main.ts                window, CSP, media protocol, lifecycle
  ipc/handlers.ts        every IPC handler; zod-validated input; Result<T> responses
  ipc/validators.ts
  services/              paths (authorised roots), folderScan, destination, storage, engine
apps/desktop/preload/    contextBridge: narrow typed `window.pixvani` API (no generic invoke)
apps/desktop/renderer/   React 19 + Tailwind v4 + Zustand UI
database/                node:sqlite connection, migrations (SQL), repositories
engine/                  Python worker (stdin/stdout JSON lines), pixvani_engine package
shared/                  types, IPC contract, constants (used by all TS layers)
scripts/                 engine setup, UI capture
```

## Key decisions
- **Electron 45 + electron-vite + Vite 8, React 19, TS 5.9, Tailwind 4, Zustand 5.**
- **SQLite via built-in `node:sqlite`** (Electron 45 ships Node 24 / SQLite 3.54). No native module rebuilds; same code runs under Vitest. WAL, foreign keys, `BEGIN IMMEDIATE` transactions, append-only numbered migrations.
- **Security:** `contextIsolation`, `sandbox`, no `nodeIntegration`, strict CSP, navigation and new windows blocked, all permission requests denied, IPC sender URL verified. Renderer-supplied paths must lie inside an *authorised root* (folder chosen through the native picker or stored in a project); symlinks are resolved before the containment check.
- **Engine:** a supervised Python child process speaking line-delimited JSON (`{id,type,payload}` → `{id,ok,data|error}`; unsolicited `{event,data}` for progress). Auto-restarts up to 3 times. Status is derived only from real `health` responses: *Ready* requires core imaging libraries and every model required by the implemented stages.
- **Data never written to source folders.** DB and caches live under Electron `userData`. User-chosen banner image is copied into `userData/media` and served by the `pixvani-media:` protocol, restricted to that folder.

## Planned grouping strategy (Phases 3–4)
Candidate retrieval (time window + pHash/dHash + embedding ANN) → pairwise evidence (embedding similarity, face-set match via face embeddings with Hungarian assignment, person count, layout, background) → conservative agglomerative clustering with complete-linkage-style consistency checks to prevent chaining → per-cluster confidence. Person-set changes (someone joins) split clusters; occluded faces tolerated via partial matching.
Implemented (Phase 4): candidates come from time/order neighbours and pHash bands; pair evidence = face-set match (`analysis/faces.ts`) + DINOv2 scene cosine + pHash/dHash + time; blocked pairs never share a group; same people + strong scene relaxes pHash. Faces/embeddings live in `faces` and `images.image_embedding` (migration 004); models are listed in `engine/models.json`.

## Planned quality scoring (Phase 5)
Per-face: eye openness (landmark EAR), sharpness (Laplacian variance on face crop), blur, visibility/occlusion, pose. Group aggregate uses mean + lowest reliable face + counts of closed-eye/blurred faces, so one sharp face cannot mask bad ones. Missing measurements are excluded (not zeroed) and coverage/confidence is reported separately. Context profiles (posed group, couple, portrait, candid, ritual, décor).

## Risks
Model licensing (many face models are research-only), group-photo face detection of small faces, cluster chaining, RAW decoding coverage, memory on 16 GB with 50k photos, exFAT drive disconnects.
