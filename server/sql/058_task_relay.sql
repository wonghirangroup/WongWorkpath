-- ส่งต่อแผนก (relay, task-lifecycle-backend.md section 7)
-- relay_legs = JSON array of legs, each { divisionId, division, assigneeIds, reviewerIds, passedAt }
-- relay_leg = index of the leg the task is on now, NULL = not a relay task
-- Add-only with NULL defaults so the site on main keeps working
ALTER TABLE project_task ADD COLUMN relay_legs TEXT NULL;
ALTER TABLE project_task ADD COLUMN relay_leg INT NULL;
