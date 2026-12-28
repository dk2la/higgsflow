import { parse } from 'node:path'
import { z } from 'zod'
import { isPlaceholder } from '../../shared/media'
import { FIRST_VIEW, LEAST_ZOOM, MOST_ZOOM, VIEW_SIZE } from '../../shared/view3d'
import { folderOf } from '../files'
import { Refusal } from '../refusal'
import { defineAction } from './action'
import { existing, idFor, newId, resultId } from './board'

/** An Agent says only what differs from how a model is shown at first. */
export const view3d = z.strictObject({
  turn: z.number().default(FIRST_VIEW.turn)
    .describe('Degrees around the model: 0 shows its front, 90 its left side, 180 its back, 270 its right side.'),
  tilt: z.number().min(-90).max(90).default(FIRST_VIEW.tilt)
    .describe('Degrees above it: 0 is level with it, 90 looks straight down on it, -90 up from below.'),
  zoom: z.number().min(LEAST_ZOOM).max(MOST_ZOOM).default(FIRST_VIEW.zoom).describe('1 shows all of it, 2 twice as large.'),
  centre: z.tuple([z.number(), z.number(), z.number()]).default(FIRST_VIEW.centre)
    .describe('What is in the middle of the picture: how far left, up and to the front from the middle of the model, as parts of its size.'),
  colours: z.boolean().default(FIRST_VIEW.colours).describe('False shows only its shape.'),
})
const view = view3d.default(FIRST_VIEW).describe('From where to look at it, and how. Left out, a little from the side and from above, as on its Node.')

export const saveView = defineAction({
  name: 'save_view',
  description: 'Saves what a 3D Result looks like from one side as a picture, which becomes an image Asset of the Project. '
    + 'Returns the id of the picture. Refused for a format the app cannot show, for one made for practice, and while the window of the app is closed.',
  input: z.strictObject({ id: newId, resultId: resultId.describe('The id of the 3D Result.'), view }),
  async stage(input, { files, pictures, read }) {
    await read(async (rows, sql) => {
      const model = await existing(rows, 'results', input.resultId)
      if (model.kind !== '3d') throw new Refusal(`"${model.name}" is not a 3D model.`)
      if (isPlaceholder(model)) throw new Refusal(`"${model.name}" only stands for a 3D model. It was made for practice.`)
      const [missing] = await files.missing(await folderOf(sql, model.projectId), model)
      if (missing) throw new Refusal(`The file "${missing}" is missing from the folder of this Project. Put it back and try again.`)
    })
    const [picture] = await pictures.of3d(input.resultId, [input.view], VIEW_SIZE)
    return { staged: [await files.stagePng(picture!)] }
  },
  async run({ input, rows, staged, place, newId, now }) {
    const model = await existing(rows, 'results', input.resultId)
    // Like a picture put straight into a Port, it belongs to no Node.
    const named = { kind: 'image', name: `${parse(model.name).name} view` } as const
    const id = await idFor(rows, 'results', input.id ?? newId())
    await rows.insert('results', {
      ...named, id, projectId: model.projectId, nodeId: '', runId: null, jobId: null, practice: false, status: 'kept', origin: 'file',
      ...(await place(staged[0]!, model.projectId, named)), cameFrom: { resultId: model.id, view: input.view }, seed: 0, prompt: '',
      modelId: null, modelName: null, settings: null, credits: 0, madeFrom: null, createdAt: now, position: await rows.nextPosition(),
    })
    return { summary: `save a view of ${model.name}`, result: { id } }
  },
})
