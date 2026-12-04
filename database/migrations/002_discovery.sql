-- Phase 2: discovery bookkeeping, metadata/thumbnail state, persisted activity log.
ALTER TABLE images ADD COLUMN meta_status TEXT NOT NULL DEFAULT 'pending'; -- pending | done | failed | unsupported | missing
ALTER TABLE images ADD COLUMN meta_error TEXT;
ALTER TABLE images ADD COLUMN thumb_path TEXT;
ALTER TABLE images ADD COLUMN thumb_w INTEGER;
ALTER TABLE images ADD COLUMN thumb_h INTEGER;
ALTER TABLE images ADD COLUMN is_raw INTEGER NOT NULL DEFAULT 0;
ALTER TABLE images ADD COLUMN companion_key TEXT; -- lower(dir/stem): links RAW+JPEG pairs of one exposure
ALTER TABLE images ADD COLUMN seen_run INTEGER NOT NULL DEFAULT 0;
CREATE INDEX idx_images_meta ON images(project_id, meta_status);
CREATE INDEX idx_images_companion ON images(project_id, companion_key);
CREATE INDEX idx_images_capture ON images(project_id, capture_time);

ALTER TABLE processing_jobs ADD COLUMN failed INTEGER NOT NULL DEFAULT 0;
ALTER TABLE processing_jobs ADD COLUMN elapsed_ms INTEGER NOT NULL DEFAULT 0;

CREATE TABLE job_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  level TEXT NOT NULL,
  message TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_job_events_project ON job_events(project_id, id DESC);
