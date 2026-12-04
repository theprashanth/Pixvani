-- Phase 3: fingerprints and duplicate / similarity groups.
ALTER TABLE images ADD COLUMN phash TEXT;
ALTER TABLE images ADD COLUMN dhash TEXT;
ALTER TABLE images ADD COLUMN pixel_sig BLOB;
ALTER TABLE images ADD COLUMN hash_status TEXT NOT NULL DEFAULT 'pending'; -- pending | done | failed
CREATE INDEX idx_images_hash ON images(project_id, hash_status);
CREATE INDEX idx_images_sha ON images(project_id, sha256);

CREATE TABLE similarity_groups (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,                       -- exact | identical | similar
  representative_image_id INTEGER REFERENCES images(id) ON DELETE SET NULL,
  confidence REAL NOT NULL,                 -- 0..1 grouping confidence (not photo quality)
  confidence_label TEXT NOT NULL,           -- high | medium | low
  needs_review INTEGER NOT NULL DEFAULT 0,
  manual INTEGER NOT NULL DEFAULT 0,        -- 1 = user-edited; never overwritten by re-analysis
  dismissed INTEGER NOT NULL DEFAULT 0,     -- 1 = user said "not duplicates"
  metrics_json TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_groups_project ON similarity_groups(project_id, kind, dismissed);

CREATE TABLE similarity_group_members (
  group_id INTEGER NOT NULL REFERENCES similarity_groups(id) ON DELETE CASCADE,
  image_id INTEGER NOT NULL UNIQUE REFERENCES images(id) ON DELETE CASCADE,
  phash_distance INTEGER,                   -- Hamming distance to the representative
  exact_of_image_id INTEGER REFERENCES images(id) ON DELETE SET NULL, -- set when this file is a duplicate copy of another member
  PRIMARY KEY (group_id, image_id)
);
