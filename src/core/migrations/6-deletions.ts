/**
 * Deletions of Projects that have begun. The folder goes to the system Trash outside any transaction, so after a crash this
 * says how far it came. See `deleting.ts`. The row goes with its Project.
 */
export const deletions = `
  CREATE TABLE deletions (
    id text PRIMARY KEY,
    project_id text NOT NULL REFERENCES projects ON DELETE CASCADE,
    actor jsonb NOT NULL,
    -- The export in the Project's folder.
    file text NOT NULL,
    -- What the export holds. Empty until it is complete.
    fingerprint text
  );
`
