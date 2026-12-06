-- ArcFace R50 embeddings (512 × float32, L2-normalised) for recognising people; SFace stays for grouping.
-- An empty blob marks a face the engine could not embed (so it is not retried on every run).
ALTER TABLE faces ADD COLUMN arc_embedding BLOB;
-- 1: the face was added to a named person by matching (not by clustering). Re-derived after clustering and labelling.
ALTER TABLE faces ADD COLUMN attached INTEGER NOT NULL DEFAULT 0;
