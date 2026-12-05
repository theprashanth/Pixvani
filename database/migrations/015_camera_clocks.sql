-- Clock sync between cameras. camera_time is what the camera recorded (never changed); capture_time becomes the
-- corrected time (camera_time + the camera's offset) that grouping, moments and ordering use.
ALTER TABLE images ADD COLUMN camera_time TEXT;
ALTER TABLE images ADD COLUMN body_serial TEXT;
UPDATE images SET camera_time = capture_time;
CREATE TABLE camera_clocks (
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  camera_key TEXT NOT NULL,
  offset_s INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (project_id, camera_key)
);
