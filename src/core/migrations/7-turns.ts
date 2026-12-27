/**
 * `turns` says who undid and redid an entry, and when. What was sent together with generating can be undone now, and like every
 * other change it ends what could have been redone before it.
 */
export const turns = `
  ALTER TABLE activity ADD COLUMN turns jsonb NOT NULL DEFAULT '[]';
  UPDATE activity SET undoable = true
    WHERE NOT undoable AND actions ? 'generate' AND NOT actions ? 'create_project'
      AND EXISTS (SELECT 1 FROM jsonb_array_elements(changes) AS change WHERE change->>'table' <> 'runs');
  UPDATE activity AS older SET state = 'replaced'
    WHERE state = 'undone' AND EXISTS (
      SELECT 1 FROM activity AS later
      WHERE later.project_id = older.project_id AND later.id > older.id AND later.undoable AND later.actions ? 'generate'
    );
`
