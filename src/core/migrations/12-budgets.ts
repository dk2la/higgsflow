/**
 * What the user lets Agents spend in a Project without asking, `{ id, credits }`, and which Budget a Run was taken from. Undo and redo
 * never write either of them, so what the Activity holds stays as it is.
 */
export const budgets = `
  ALTER TABLE projects ADD COLUMN budget jsonb;
  ALTER TABLE runs ADD COLUMN budget_id text;
`
