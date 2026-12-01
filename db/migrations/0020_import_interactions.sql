-- 0020: one open next action per Person (task 23.1, AC-R9.2) and the Timeline read of imported interactions (tasks 19.3,
-- 20.2). Forward-only. No new table, so purge_demo_workspace needs no change.
-- next_actions: the Next_Action_Engine upserts the open row on (workspace_id, person_id) WHERE status = 'open'; done or
-- replaced rows keep their history. Nothing wrote next_actions before this migration, so no existing rows can clash.
-- interactions: import rows use ids derived from the import and the message, so a repeated import writes the same rows; the
-- index serves the per-Person newest-first reads (revival, Today, Timeline).

SET ROLE ap_migrator;

CREATE UNIQUE INDEX next_actions_one_open_idx ON next_actions (workspace_id, person_id) WHERE status = 'open';
CREATE INDEX interactions_person_time_idx ON interactions (workspace_id, person_id, occurred_at DESC);

RESET ROLE;
