/** Whether what the user made in the prototype was brought over. Not told by the first start: the database may be older than the import. */
export const prototype = `
  ALTER TABLE app_state ADD COLUMN prototype_imported boolean NOT NULL DEFAULT false;
`
