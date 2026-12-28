/** Which Result another one was made out of, such as the video of a saved frame. Nothing says so of those from before. */
export const cameFrom = `
  ALTER TABLE results ADD COLUMN came_from jsonb;

  -- Redo writes whole rows from what was undone, so those need the new field too. Where there is no row, nothing is set.
  UPDATE activity SET changes = (
    SELECT jsonb_agg(CASE WHEN change->>'table' = 'results'
      THEN jsonb_set(jsonb_set(change, '{before,cameFrom}', 'null'), '{after,cameFrom}', 'null')
      ELSE change END ORDER BY place)
    FROM jsonb_array_elements(changes) WITH ORDINALITY AS each(change, place)
  ) WHERE state = 'undone' AND changes @> '[{"table": "results"}]';
`
