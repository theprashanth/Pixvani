# Pixvani — Your Moments. Your Choice.

Local, private, AI-assisted wedding photo selection & culling for macOS (Apple Silicon). Windows later.

## Status
Version 0.1.0: scanning, duplicate and similar-shot grouping, face and quality analysis, automatic selection, keyboard review, and verified export. Packaged for macOS on Apple Silicon (`npm run engine:runtime`, then `npm run package` → `release/*.dmg`).

## Requirements
- macOS on Apple Silicon, Node.js 22+ (tested 24.11), Python 3.11+ (tested 3.13)

## Setup & run
```bash
npm install
npm run engine:setup     # creates engine/.venv (NumPy, OpenCV, Pillow, rawpy, ONNX Runtime, MediaPipe)
npm run dev              # development with hot reload
npm run build && npm start   # production build preview
```

## Tests
```bash
npm test                 # TypeScript unit tests (Vitest)
npm run test:engine      # Python engine tests
npm run typecheck
```

## Docs
[ARCHITECTURE](ARCHITECTURE.md) · [TESTING](TESTING.md) · [Licences](docs/LICENCES.md)

## Safety guarantees
Source photos are only ever read. Pixvani never moves, modifies, compresses or deletes originals, and never uploads anything.
