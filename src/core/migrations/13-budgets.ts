/** What the user lets Agents spend in a Project without asking, `{ id, credits }`, and which Budget a Run was taken from. */
export const budgets = `
  ALTER TABLE projects ADD COLUMN budget jsonb;
  ALTER TABLE runs ADD COLUMN budget_id text;

  -- Undo works from whole rows, so those in the Activity need the new fields too. Where there is no row, nothing is set.
  UPDATE activity SET changes = (
    SELECT jsonb_agg(CASE change->>'table'
      WHEN 'projects' THEN jsonb_set(jsonb_set(change, '{before,budget}', 'null'), '{after,budget}', 'null')
      WHEN 'runs' THEN jsonb_set(jsonb_set(change, '{before,budgetId}', 'null'), '{after,budgetId}', 'null')
      ELSE change END ORDER BY place)
    FROM jsonb_array_elements(changes) WITH ORDINALITY AS each(change, place)
  ) WHERE changes @> '[{"table": "projects"}]' OR changes @> '[{"table": "runs"}]';
`
