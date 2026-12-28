/**
 * Which Action started a Run, and which one made a Result out of another. Before, the app told both by the Model, from a list that may
 * change.
 */
export const runActions = `
  ALTER TABLE runs ADD COLUMN action text;

  CREATE FUNCTION pg_temp.action_of(result_id text, model_id text) RETURNS text LANGUAGE sql AS $$
    SELECT CASE
      WHEN result_id IS NULL THEN 'generate'
      WHEN model_id IN ('image_background_remover', 'video_background_remover') THEN 'remove_background'
      ELSE 'upscale_result' END
  $$;
  -- What says a moment or a view is a frame of a video or a view of a 3D model, which no Run made.
  CREATE FUNCTION pg_temp.with_action(came_from jsonb, model_id text) RETURNS jsonb LANGUAGE sql AS $$
    SELECT CASE WHEN jsonb_typeof(came_from) = 'object' AND NOT came_from ?| array['moment', 'view']
      THEN came_from || jsonb_build_object('action', pg_temp.action_of(came_from->>'resultId', model_id)) ELSE came_from END
  $$;
  UPDATE runs SET action = pg_temp.action_of(result_id, model_id);
  ALTER TABLE runs ALTER COLUMN action SET NOT NULL;
  UPDATE results SET came_from = pg_temp.with_action(came_from, model_id) WHERE came_from IS NOT NULL;

  -- Undo works from whole rows, so those in the Activity need the new fields too. Where there is no row, nothing is set.
  CREATE FUNCTION pg_temp.upgraded(name text, line jsonb) RETURNS jsonb LANGUAGE sql AS $$
    SELECT CASE
      WHEN jsonb_typeof(line) <> 'object' THEN line
      WHEN name = 'runs' THEN line || jsonb_build_object('action', pg_temp.action_of(line->>'resultId', line->>'modelId'))
      WHEN name = 'results' THEN line || jsonb_build_object('cameFrom', pg_temp.with_action(line->'cameFrom', line->>'modelId'))
      ELSE line END
  $$;
  UPDATE activity SET changes = (
    SELECT jsonb_agg(change || jsonb_build_object(
      'before', pg_temp.upgraded(change->>'table', change->'before'), 'after', pg_temp.upgraded(change->>'table', change->'after')
    ) ORDER BY place)
    FROM jsonb_array_elements(changes) WITH ORDINALITY AS each(change, place)
  ) WHERE changes @> '[{"table": "runs"}]' OR changes @> '[{"table": "results"}]';
`
