/** The voices Higgsfield last listed, and the one chosen on each Node: `{ id, name, type }`, also when it is no longer listed. */
export const voices = `
  CREATE TABLE voices (
    id text PRIMARY KEY,
    name text NOT NULL,
    type text NOT NULL,
    example text,
    listed boolean NOT NULL,
    used_at bigint,
    position bigint NOT NULL
  );

  ALTER TABLE nodes ADD COLUMN voice jsonb;
  -- Undo and redo write whole rows, so those need the new field too.
  CREATE FUNCTION pg_temp.with_voice(node jsonb) RETURNS jsonb LANGUAGE sql AS $$
    SELECT CASE WHEN jsonb_typeof(node) = 'object' THEN node || '{"voice": null}' ELSE node END
  $$;
  UPDATE activity SET changes = (
    SELECT jsonb_agg(CASE WHEN change->>'table' = 'nodes'
      THEN change || jsonb_build_object('before', pg_temp.with_voice(change->'before'), 'after', pg_temp.with_voice(change->'after'))
      ELSE change END ORDER BY place)
    FROM jsonb_array_elements(changes) WITH ORDINALITY AS each(change, place)
  ) WHERE changes @> '[{"table": "nodes"}]';
`
