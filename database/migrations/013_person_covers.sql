-- A person's picture is now a clear front-facing face (coverFace), not simply the largest face, which could
-- be a false detection. Clear the old choice; listPeople fills missing covers on first read.
UPDATE person_clusters SET cover_face_id = NULL;
