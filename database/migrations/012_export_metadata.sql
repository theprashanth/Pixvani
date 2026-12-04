-- Step 4: Lightroom metadata on export. Options are stored per export, so a resumed export writes the same metadata.
-- Older exports default to none (they started without it).
ALTER TABLE exports ADD COLUMN xmp_sidecars INTEGER NOT NULL DEFAULT 0;  -- .xmp sidecar beside each proprietary RAW copy
ALTER TABLE exports ADD COLUMN xmp_embed INTEGER NOT NULL DEFAULT 0;     -- XMP written into the JPEG copies (never the originals)
-- What was written for each photo: sidecar | embedded | none | 'skipped: <reason>'
ALTER TABLE export_items ADD COLUMN meta TEXT;
