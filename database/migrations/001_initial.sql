-- Pixvani schema v1: projects, sources, discovered images, decisions, jobs, exports, preferences.
CREATE TABLE preferences (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE projects (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  event_type TEXT NOT NULL,
  event_date TEXT,
  notes TEXT,
  destination_path TEXT NOT NULL,
  selection_mode TEXT NOT NULL DEFAULT 'strict',
  preferences_json TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'not_started',
  archived INTEGER NOT NULL DEFAULT 0,
  cover_image_id INTEGER,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_projects_created ON projects(created_at DESC);

CREATE TABLE project_sources (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  path TEXT NOT NULL,
  recursive INTEGER NOT NULL DEFAULT 1,
  volume_path TEXT,
  photo_count INTEGER,
  total_bytes INTEGER,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE(project_id, path)
);

CREATE TABLE images (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  source_id INTEGER NOT NULL REFERENCES project_sources(id) ON DELETE CASCADE,
  abs_path TEXT NOT NULL,
  rel_path TEXT NOT NULL,
  filename TEXT NOT NULL,
  ext TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  mtime_ms INTEGER NOT NULL,
  capture_time TEXT,
  camera_make TEXT,
  camera_model TEXT,
  width INTEGER,
  height INTEGER,
  orientation INTEGER,
  sha256 TEXT,
  analysis_status TEXT NOT NULL DEFAULT 'pending', -- pending | analyzed | failed | unsupported
  analysis_error TEXT,
  discovered_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE(project_id, abs_path)
);
CREATE INDEX idx_images_project ON images(project_id, analysis_status);
CREATE INDEX idx_images_size ON images(project_id, size_bytes);

CREATE TABLE selection_decisions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  image_id INTEGER NOT NULL UNIQUE REFERENCES images(id) ON DELETE CASCADE,
  decision TEXT NOT NULL,          -- selected | rejected
  origin TEXT NOT NULL,            -- ai | manual
  finalized INTEGER NOT NULL DEFAULT 0,
  reasons_json TEXT,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_decisions_project ON selection_decisions(project_id, decision, finalized);

CREATE TABLE processing_jobs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  stage TEXT NOT NULL,
  status TEXT NOT NULL,            -- queued | running | paused | cancelled | failed | done
  processed INTEGER NOT NULL DEFAULT 0,
  total INTEGER,
  checkpoint_json TEXT,
  error TEXT,
  started_at TEXT,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  finished_at TEXT
);
CREATE INDEX idx_jobs_project ON processing_jobs(project_id, status);

CREATE TABLE export_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  destination TEXT NOT NULL,
  status TEXT NOT NULL,
  files_copied INTEGER NOT NULL DEFAULT 0,
  files_failed INTEGER NOT NULL DEFAULT 0,
  files_skipped INTEGER NOT NULL DEFAULT 0,
  total_bytes INTEGER NOT NULL DEFAULT 0,
  started_at TEXT NOT NULL,
  finished_at TEXT
);

CREATE TABLE model_versions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  model_id TEXT NOT NULL,
  version TEXT NOT NULL,
  license TEXT NOT NULL,
  sha256 TEXT,
  installed_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE(model_id, version)
);

CREATE TABLE notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  level TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT,
  read INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
