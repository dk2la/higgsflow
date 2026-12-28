/** Results of several files. `parts` says, like `file`, where the others are in the folder of the Project. */
export const parts = `
  ALTER TABLE results ADD COLUMN parts jsonb NOT NULL DEFAULT '[]';

  -- Redo writes whole rows from what was undone, so those need the new field too. Where there is no row, nothing is set.
  UPDATE activity SET changes = (
    SELECT jsonb_agg(CASE WHEN change->>'table' = 'results'
      THEN jsonb_set(jsonb_set(change, '{before,parts}', '[]'), '{after,parts}', '[]')
      ELSE change END ORDER BY place)
    FROM jsonb_array_elements(changes) WITH ORDINALITY AS each(change, place)
  ) WHERE state = 'undone' AND changes @> '[{"table": "results"}]';
`
