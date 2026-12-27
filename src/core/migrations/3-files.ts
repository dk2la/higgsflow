/**
 * Pictures become files. The steps here only make room for them: `oldPictures.ts` moves them one by one after this, and until
 * then `picture_id` says which of `pictures` a Result has.
 */
export const files = `
  -- The name of its folder in the HiggsFlow folder. Empty until its first file.
  ALTER TABLE projects ADD COLUMN folder text;
  -- Relative to that folder.
  ALTER TABLE results ADD COLUMN file text;
  UPDATE activity SET changes = replace(changes::text, '"pictureId": null', '"file": null')::jsonb
    WHERE strpos(changes::text, '"pictureId": null') > 0;
`
