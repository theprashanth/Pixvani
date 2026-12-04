-- Phase 5: eyes of small faces (group photos) are read from the full-resolution original.
-- eye_px = short side of the face, in pixels of the image the eye model saw (the scorer trusts eyes from this size up).
ALTER TABLE faces ADD COLUMN eye_px REAL;
-- Re-measure photos with small faces: their eye readings came from the 1600 px copy and were mostly noise.
UPDATE images SET quality_status = 'pending'
  WHERE quality_status = 'done' AND id IN (SELECT image_id FROM faces WHERE size_px < 64);
