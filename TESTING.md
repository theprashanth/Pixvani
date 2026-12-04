# Testing

| Command | Scope |
|---|---|
| `npm test` | Vitest: migrations, repositories, dashboard stats maths, folder scan, destination validation, path guard (symlink escape) |
| `npm run test:engine` | Python: protocol validation, worker health, error resilience, shutdown |
| `npm run typecheck` | main/preload/shared and renderer TS projects |
| `PIXVANI_USERDATA=… PIXVANI_SHOTS=… npx electron scripts/capture-ui.mjs` | Launches the built app in an isolated profile and saves screenshots (`PIXVANI_PAGES`, `PIXVANI_THEMES`) |

Spec acceptance cases 1–14 (duplicates, grouping, export integrity, disconnection, restart, benchmarks) are **not yet executed** — they depend on Phases 2–9. Fixture collections will live in `tests/fixtures` (synthetic) plus a private, user-supplied benchmark set never committed to git.
