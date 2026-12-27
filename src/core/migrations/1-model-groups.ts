/** `app_state` has one row. The check on its key keeps it that way. */
export const modelGroups = `
  CREATE TABLE app_state (
    only_row boolean PRIMARY KEY DEFAULT true CHECK (only_row),
    schema_version integer NOT NULL,
    revision bigint NOT NULL
  );
  INSERT INTO app_state (schema_version, revision) VALUES (0, 0);

  CREATE TABLE activity (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    at timestamptz NOT NULL,
    actor jsonb NOT NULL,
    action text NOT NULL,
    summary text NOT NULL,
    changes jsonb NOT NULL
  );

  CREATE TABLE model_groups (
    id text PRIMARY KEY,
    name text NOT NULL,
    model_ids jsonb NOT NULL,
    aspect_ratio text,
    position integer NOT NULL
  );
`
