-- "Keep this too" suggestions: the user's answers. 'keep' also writes a keep choice, 'no' a leave-out choice; this table
-- remembers that those choices answered a suggestion, so the rest of the group still counts as not looked at.
CREATE TABLE suggestion_answers (
  image_id INTEGER PRIMARY KEY REFERENCES images(id) ON DELETE CASCADE,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  answer TEXT NOT NULL CHECK (answer IN ('keep', 'no')),
  -- Answered in bulk ("Keep all"): the choice stands, but it does not teach the learner (one click is not N judgements).
  bulk INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_suggestion_answers_project ON suggestion_answers(project_id);
