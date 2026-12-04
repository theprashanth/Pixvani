-- Phase 4: faces, anonymous person clusters and image embeddings.
ALTER TABLE images ADD COLUMN face_status TEXT NOT NULL DEFAULT 'pending'; -- pending | done | failed
ALTER TABLE images ADD COLUMN face_count INTEGER;
ALTER TABLE images ADD COLUMN image_embedding BLOB;                         -- DINOv2 ViT-S/14 CLS, 384 × float32, L2-normalised
CREATE INDEX idx_images_face ON images(project_id, face_status);

-- Anonymous, project-scoped people. Never named or inferred automatically; the user may add an optional role label.
CREATE TABLE person_clusters (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  label TEXT,                                -- NULL | bride | groom | family | friend | relative
  face_count INTEGER NOT NULL DEFAULT 0,
  cover_face_id INTEGER,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_person_project ON person_clusters(project_id);

CREATE TABLE faces (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  image_id INTEGER NOT NULL REFERENCES images(id) ON DELETE CASCADE,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  x REAL NOT NULL, y REAL NOT NULL, w REAL NOT NULL, h REAL NOT NULL, -- normalised 0..1 in the oriented image
  confidence REAL NOT NULL,
  size_px REAL NOT NULL,                     -- short side in the 1600 px analysis image
  roll REAL, yaw REAL,
  landmarks_json TEXT NOT NULL,              -- 5 points, normalised
  embedding BLOB NOT NULL,                   -- SFace 128 × float32, L2-normalised
  cluster_id INTEGER REFERENCES person_clusters(id) ON DELETE SET NULL
);
CREATE INDEX idx_faces_image ON faces(image_id);
CREATE INDEX idx_faces_project ON faces(project_id, cluster_id);
