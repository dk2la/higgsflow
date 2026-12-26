/**
 * What undo and redo need to know of each entry of the Activity. `state` is "done", "undone" (can be redone) or "replaced"
 * (undone, and then something else was done). `undone_at` is the revision that undid it. `field` names what was typed into,
 * so that more typing there can join the entry.
 */
export const undo = `
  ALTER TABLE activity ADD COLUMN undoable boolean NOT NULL DEFAULT false;
  ALTER TABLE activity ADD COLUMN state text NOT NULL DEFAULT 'done';
  ALTER TABLE activity ADD COLUMN undone_at bigint;
  ALTER TABLE activity ADD COLUMN field text;
  UPDATE activity SET undoable = NOT (actions ?| ARRAY['create_project', 'generate', 'receive_result']);
  CREATE INDEX activity_undone ON activity (project_id, id) WHERE state = 'undone';
`
