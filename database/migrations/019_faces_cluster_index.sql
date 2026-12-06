-- Faces by person: the People list counts each person's photos (COUNT DISTINCT image_id per cluster). Without this
-- index every person meant a scan of all faces: 11 s for the 226 people of a 22,000-face wedding, freezing the app.
CREATE INDEX IF NOT EXISTS idx_faces_cluster ON faces(cluster_id, image_id);
