-- Phase 6: the user's own keep / leave-out choices. Automatic decisions are computed from groups and scores, never stored.
CREATE TABLE selection_overrides (
  image_id INTEGER PRIMARY KEY REFERENCES images(id) ON DELETE CASCADE,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  decision TEXT NOT NULL CHECK (decision IN ('keep', 'reject')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_selection_overrides_project ON selection_overrides(project_id);
