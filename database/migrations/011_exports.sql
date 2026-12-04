-- Phase 8: exports of the kept originals. The item list is a snapshot taken when the export starts, so a resumed
-- export copies exactly what was selected then. Sources are only read; nothing in the destination is overwritten.
CREATE TABLE exports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  folder TEXT NOT NULL,                     -- absolute export folder inside the project's destination
  mode TEXT NOT NULL,                       -- selection mode at the start
  status TEXT NOT NULL,                     -- running | paused | done | failed | cancelled
  total INTEGER NOT NULL,
  total_bytes INTEGER NOT NULL,
  report_csv TEXT,
  report_html TEXT,
  error TEXT,
  started_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  finished_at TEXT
);
CREATE INDEX idx_exports_project ON exports(project_id);
CREATE TABLE export_items (
  export_id INTEGER NOT NULL REFERENCES exports(id) ON DELETE CASCADE,
  image_id INTEGER NOT NULL REFERENCES images(id) ON DELETE CASCADE,
  rel_dest TEXT NOT NULL,                   -- planned path inside the export folder
  final_rel TEXT,                           -- actual path (differs after a name clash)
  status TEXT NOT NULL DEFAULT 'pending',   -- pending | copied | skipped | failed
  sha256 TEXT,
  error TEXT,
  PRIMARY KEY (export_id, image_id)
);
CREATE INDEX idx_export_items_status ON export_items(export_id, status);
