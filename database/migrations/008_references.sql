-- Reference photos the user supplies for a project (bride, groom, family), so their person clusters are labelled
-- without manual tagging. Only the face embedding and a small face crop (in the app data folder) are kept.
CREATE TABLE reference_faces (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  label TEXT NOT NULL,                 -- bride | groom | family | friend | relative
  source_name TEXT,                    -- file name of the photo the user chose (display only)
  crop_path TEXT,                      -- face crop JPEG under userData/references/<project>/
  embedding BLOB NOT NULL,             -- SFace 128 × float32, L2-normalised
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_reference_faces_project ON reference_faces(project_id);
-- Who set a cluster's label: 'user' (People panel, always wins) or 'reference' (matched to a reference photo, re-derived).
ALTER TABLE person_clusters ADD COLUMN label_source TEXT;
UPDATE person_clusters SET label_source = 'user' WHERE label IS NOT NULL;
