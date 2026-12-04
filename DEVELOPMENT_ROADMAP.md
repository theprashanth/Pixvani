# Development Roadmap

1. **Foundation** — Electron/React/TS, tokens, shell, dashboard, SQLite, secure IPC, themes. ✅
2. **Storage integration** — wizard ✅ (early), volume detection ✅, validation ✅; file discovery into `images`, EXIF metadata, thumbnail cache, scan jobs with checkpoints. ⏳
3. **Duplicate detection** — size prefilter + SHA-256, normalised pixel hash, pHash/dHash, review UI.
4. **Faces & grouping** — licensed model selection, face detection/landmarks/embeddings, image embeddings, conservative clustering, manual merge/split.
5. **Quality scoring** — face & global metrics, context profiles, adjustable weights.
6. **Selection** — Strict/Balanced/Conservative/Manual, explanations, overrides.
7. **Review workspace** — virtualised grid, groups, compare, keyboard shortcuts, undo/redo.
8. **Export & reports** — verified copies, collision handling, resumable, CSV/HTML.
9. **Optimisation & reliability** — ANN search, memory limits, disconnect recovery, benchmarks.
10. **Production** — accessibility, security review, licence review, packaging (arm64), docs.
