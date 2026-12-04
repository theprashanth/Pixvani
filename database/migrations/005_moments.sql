-- Moments: consecutive photos of one scene (e.g. a ritual step), a layer above shot groups.
CREATE TABLE moments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  start_time TEXT NOT NULL,
  end_time TEXT NOT NULL,
  photo_count INTEGER NOT NULL
);
CREATE INDEX idx_moments_project ON moments(project_id, start_time);
ALTER TABLE images ADD COLUMN moment_id INTEGER REFERENCES moments(id) ON DELETE SET NULL;
CREATE INDEX idx_images_moment ON images(moment_id);
