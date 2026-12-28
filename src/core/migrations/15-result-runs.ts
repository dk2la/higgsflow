/** The Result that a Run upscales or removes the background of. A Run from before belongs to its Node. */
export const resultRuns = `
  ALTER TABLE runs ADD COLUMN result_id text;

  -- Undo works from whole rows, so those in the Activity need the new field too. Where there is no row, nothing is set.
  UPDATE activity SET changes = (
    SELECT jsonb_agg(CASE change->>'table'
      WHEN 'runs' THEN jsonb_set(jsonb_set(change, '{before,resultId}', 'null'), '{after,resultId}', 'null')
      ELSE change END ORDER BY place)
    FROM jsonb_array_elements(changes) WITH ORDINALITY AS each(change, place)
  ) WHERE changes @> '[{"table": "runs"}]';
`
