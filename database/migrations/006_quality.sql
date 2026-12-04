-- Phase 5: measured quality metrics per photo and per face (scoring/weights are computed in the app).
ALTER TABLE images ADD COLUMN quality_status TEXT NOT NULL DEFAULT 'pending';
CREATE TABLE image_quality (
  image_id INTEGER PRIMARY KEY REFERENCES images(id) ON DELETE CASCADE,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  sharpness REAL NOT NULL,          -- Laplacian variance of the sharpest 10% of tiles (1000 px copy)
  sharpness_global REAL NOT NULL,   -- Laplacian variance of the whole frame
  brightness REAL NOT NULL,         -- mean luminance 0..1
  clipped_highlights REAL NOT NULL, -- fraction of pixels >= 250
  crushed_shadows REAL NOT NULL,    -- fraction of pixels <= 5
  noise REAL NOT NULL               -- Immerkaer noise sigma (8-bit levels)
);
CREATE INDEX idx_image_quality_project ON image_quality(project_id);
ALTER TABLE faces ADD COLUMN q_sharpness REAL;
ALTER TABLE faces ADD COLUMN q_brightness REAL;
ALTER TABLE faces ADD COLUMN q_clipped REAL;
ALTER TABLE faces ADD COLUMN eyes_found INTEGER;
ALTER TABLE faces ADD COLUMN blink_left REAL;
ALTER TABLE faces ADD COLUMN blink_right REAL;
ALTER TABLE faces ADD COLUMN look_down REAL;
ALTER TABLE faces ADD COLUMN smile REAL;
