# Pixvani — Your Moments. Your Choice.

Local, private, AI-assisted wedding photo selection & culling for macOS (Apple Silicon). Windows later.

## Status
Phase 1 (application foundation) is complete. See [PROGRESS.md](PROGRESS.md).

## Requirements
- macOS on Apple Silicon, Node.js 22+ (tested 24.11), Python 3.11+ (tested 3.13)

## Setup & run
```bash
npm install
npm run engine:setup     # creates engine/.venv with NumPy, OpenCV, Pillow
npm run dev              # development with hot reload
npm run build && npm start   # production build preview
```

## Tests
```bash
npm test                 # TypeScript unit tests (Vitest)
npm run test:engine      # Python engine tests
npm run typecheck
```

## Continuing development
See [HANDOFF.md](HANDOFF.md) for the current state and next steps.

## Docs
[PRODUCT_SPEC](PRODUCT_SPEC.md) · [ARCHITECTURE](ARCHITECTURE.md) · [DEVELOPMENT_ROADMAP](DEVELOPMENT_ROADMAP.md) · [PROGRESS](PROGRESS.md) · [AI_MODELS](AI_MODELS.md) · [TESTING](TESTING.md) · [CHANGELOG](CHANGELOG.md)

## Safety guarantees
Source photos are only ever read. Pixvani never moves, modifies, compresses or deletes originals, and never uploads anything.
