/**
 * The files Higgsfield knows, and under which ids. See `knownFiles.ts`. `content` is a hash of what is in the file. An id belongs to
 * the account that made it, so none of this may get into a Project file, the Activity or the window.
 */
export const knownFiles = `
  CREATE TABLE known_files (
    -- That of an upload, or of the Job that made the file.
    id text PRIMARY KEY,
    uploaded boolean NOT NULL,
    workspace text NOT NULL,
    content text NOT NULL
  );
  CREATE INDEX known_files_by_content ON known_files (content, workspace);
`
