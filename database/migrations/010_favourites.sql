-- Phase 7: photos the user marked as favourites in the review workspace.
CREATE TABLE favourites (
  image_id INTEGER PRIMARY KEY REFERENCES images(id) ON DELETE CASCADE,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_favourites_project ON favourites(project_id);
