-- Star ratings (1–5) and colour labels the photographer sets while culling; written to Lightroom (XMP) on export.
-- One row per marked photo; a photo with no rating and no colour has no row.
CREATE TABLE photo_marks (
  image_id INTEGER PRIMARY KEY REFERENCES images(id) ON DELETE CASCADE,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  rating INTEGER NOT NULL DEFAULT 0 CHECK (rating BETWEEN 0 AND 5),
  color TEXT CHECK (color IN ('red', 'yellow', 'green', 'blue', 'purple')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_photo_marks_project ON photo_marks(project_id);
