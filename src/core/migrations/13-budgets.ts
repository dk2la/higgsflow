/**
 * What the user lets Agents spend in a Project without asking, `{ id, credits }`, and which Budget a Run was taken from. Undo, also of a
 * part, never writes either of them and never brings back a Project or a Run, so what the Activity holds stays as it is.
 */
export const budgets = `
  ALTER TABLE projects ADD COLUMN budget jsonb;
  ALTER TABLE runs ADD COLUMN budget_id text;
`
