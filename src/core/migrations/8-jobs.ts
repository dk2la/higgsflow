/**
 * A Job for each Result of a Run, and what is only practice: everything generated until now was a placeholder with made-up
 * Credits. The user's own pictures have no Model, but copies of placeholders and those of the example do.
 */
export const jobs = `
  CREATE TABLE jobs (
    id text PRIMARY KEY,
    project_id text NOT NULL REFERENCES projects DEFERRABLE INITIALLY DEFERRED,
    run_id text NOT NULL REFERENCES runs DEFERRABLE INITIALLY DEFERRED,
    state text NOT NULL,
    sent_at bigint,
    higgsfield_id text,
    reason text,
    position bigint NOT NULL
  );
  CREATE INDEX jobs_of_project ON jobs (project_id);
  CREATE INDEX jobs_of_run ON jobs (run_id);

  ALTER TABLE runs ADD COLUMN practice boolean NOT NULL DEFAULT true;
  ALTER TABLE runs ALTER COLUMN practice DROP DEFAULT;

  ALTER TABLE results ADD COLUMN job_id text REFERENCES jobs DEFERRABLE INITIALLY DEFERRED;
  ALTER TABLE results ADD COLUMN practice boolean;
  UPDATE results SET practice = origin = 'generated' OR model_name IS NOT NULL;
  ALTER TABLE results ALTER COLUMN practice SET NOT NULL;

  -- Redo writes whole rows from what was undone, so those need the new fields too.
  CREATE FUNCTION pg_temp.with_practice(result jsonb) RETURNS jsonb LANGUAGE sql AS $$
    SELECT CASE WHEN jsonb_typeof(result) = 'object'
      THEN result || jsonb_build_object('jobId', null, 'practice', result->>'origin' = 'generated' OR result->>'modelName' IS NOT NULL)
      ELSE result END
  $$;
  UPDATE activity SET changes = (
    SELECT jsonb_agg(CASE WHEN change->>'table' = 'results'
      THEN change || jsonb_build_object('before', pg_temp.with_practice(change->'before'), 'after', pg_temp.with_practice(change->'after'))
      ELSE change END ORDER BY place)
    FROM jsonb_array_elements(changes) WITH ORDINALITY AS each(change, place)
  ) WHERE state = 'undone' AND changes @> '[{"table": "results"}]';
`
