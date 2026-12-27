/**
 * Everything on the Board. `position` comes from one counter that never goes back, so a row that returns by undo is again
 * where it was. Foreign keys are checked at the end of a transaction, so rows may be written in any order.
 */
export const board = `
  CREATE SEQUENCE positions;

  CREATE TABLE projects (
    id text PRIMARY KEY,
    name text NOT NULL,
    position bigint NOT NULL
  );
  ALTER TABLE app_state ADD COLUMN last_project_id text REFERENCES projects ON DELETE SET NULL;

  ALTER TABLE activity ADD COLUMN project_id text;
  ALTER TABLE activity ADD COLUMN actions jsonb;
  UPDATE activity SET actions = jsonb_build_array(action);
  ALTER TABLE activity ALTER COLUMN actions SET NOT NULL;
  ALTER TABLE activity DROP COLUMN action;
  CREATE INDEX activity_of_project ON activity (project_id, id);

  CREATE TABLE nodes (
    id text PRIMARY KEY,
    project_id text NOT NULL REFERENCES projects DEFERRABLE INITIALLY DEFERRED,
    kind text NOT NULL,
    name text NOT NULL,
    text text NOT NULL,
    model_id text,
    settings jsonb NOT NULL,
    variants integer NOT NULL,
    x double precision NOT NULL,
    y double precision NOT NULL,
    position bigint NOT NULL
  );
  CREATE INDEX nodes_of_project ON nodes (project_id);

  CREATE TABLE links (
    id text PRIMARY KEY,
    project_id text NOT NULL REFERENCES projects DEFERRABLE INITIALLY DEFERRED,
    from_node_id text NOT NULL REFERENCES nodes DEFERRABLE INITIALLY DEFERRED,
    to_node_id text NOT NULL REFERENCES nodes DEFERRABLE INITIALLY DEFERRED,
    port text NOT NULL,
    position bigint NOT NULL
  );
  CREATE INDEX links_of_project ON links (project_id);

  -- One press of Generate. Holds all that is needed to know how its Results were made.
  CREATE TABLE runs (
    id text PRIMARY KEY,
    project_id text NOT NULL REFERENCES projects DEFERRABLE INITIALLY DEFERRED,
    node_id text NOT NULL,
    state text NOT NULL,
    kind text NOT NULL,
    name text NOT NULL,
    prompt text NOT NULL,
    model_id text NOT NULL,
    model_name text NOT NULL,
    settings jsonb NOT NULL,
    credits double precision NOT NULL,
    made_from text NOT NULL,
    count integer NOT NULL,
    started_at bigint NOT NULL,
    position bigint NOT NULL
  );
  CREATE INDEX runs_of_project ON runs (project_id);

  -- Not referred to by its Result as a foreign key: like a file, a picture outlives a Result taken away by undo.
  CREATE TABLE pictures (
    id text PRIMARY KEY,
    src text NOT NULL
  );

  -- node_id may name a deleted Node: its Assets stay in the Project.
  CREATE TABLE results (
    id text PRIMARY KEY,
    project_id text NOT NULL REFERENCES projects DEFERRABLE INITIALLY DEFERRED,
    node_id text NOT NULL,
    run_id text REFERENCES runs DEFERRABLE INITIALLY DEFERRED,
    kind text NOT NULL,
    status text NOT NULL,
    origin text NOT NULL,
    name text NOT NULL,
    picture_id text,
    seed bigint NOT NULL,
    prompt text NOT NULL,
    model_id text,
    model_name text,
    settings jsonb,
    credits double precision NOT NULL,
    made_from text,
    created_at bigint NOT NULL,
    position bigint NOT NULL
  );
  CREATE INDEX results_of_project ON results (project_id);

  CREATE TABLE attached_assets (
    id text PRIMARY KEY,
    project_id text NOT NULL REFERENCES projects DEFERRABLE INITIALLY DEFERRED,
    node_id text NOT NULL REFERENCES nodes DEFERRABLE INITIALLY DEFERRED,
    port text NOT NULL,
    result_id text NOT NULL REFERENCES results DEFERRABLE INITIALLY DEFERRED,
    position bigint NOT NULL
  );
  CREATE INDEX attached_assets_of_project ON attached_assets (project_id);

  -- What Higgsfield last said about its Models. json, not jsonb, keeps the order of keys, which Outdated depends on.
  CREATE TABLE models (
    id text PRIMARY KEY,
    name text NOT NULL,
    kind text NOT NULL,
    listed boolean NOT NULL,
    params json,
    rules json,
    position bigint NOT NULL
  );
`
