-- One-time repair (2026-12-06). Before the fix of 2026-12-05, "Looks right" on an uncertain group (confidence not
-- 'high': every shot kept automatically) cleared the uncertainty without saving what was shown, so the shots the user
-- had not chosen for went back to the single automatic pick; one export copied 1 (or 0) shots of such groups.
-- Those shots are saved as kept here, as they were shown when the group was confirmed. Since the fix, confirming saves
-- every shot's choice, so a confirmed group has no unchosen shots and this changes nothing for them.
INSERT INTO selection_overrides (image_id, project_id, decision)
SELECT m.image_id, g.project_id, 'keep'
FROM similarity_groups g JOIN similarity_group_members m ON m.group_id = g.id
WHERE g.kind = 'similar' AND g.manual = 1 AND g.dismissed = 0 AND g.confidence_label != 'high'
  AND m.image_id NOT IN (SELECT image_id FROM selection_overrides);
