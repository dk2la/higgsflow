import { parse } from 'node:path'
import { z } from 'zod'
import { isVideo } from '../../shared/media'
import { folderOf } from '../files'
import { Refusal } from '../refusal'
import { defineAction } from './action'
import { existing, idFor, newId, resultId } from './board'

export const saveFrame = defineAction({
  name: 'save_frame',
  description: 'Saves what a video shows at one moment as a picture in the full size of the video, which becomes an image Asset of the Project. A next clip can go on from the last frame when that is put into its first frame. Takes no Credits. Returns the id of the picture and the moment at which its frame begins.',
  input: z.strictObject({
    id: newId, resultId: resultId.describe('The id of the video.'),
    moment: z.number().nonnegative().optional().describe('In seconds from the start of the video. Left out, or after its end, the last frame is saved.'),
  }),
  async stage(input, { files, pictures, read }) {
    await read(async (rows, sql) => {
      const video = await existing(rows, 'results', input.resultId)
      if (video.kind !== 'video') throw new Refusal(`"${video.name}" is not a video.`)
      if ((await files.missing(await folderOf(sql, video.projectId), video)).length) {
        throw new Refusal(`The file "${video.file ?? video.name}" is missing from the folder of this Project. Put it back and try again.`)
      }
      if (!isVideo(video)) throw new Refusal(`"${video.name}" is only a placeholder for a video, so it gives no frames.`)
    })
    const [frame] = await pictures.ofVideo(input.resultId, [input.moment ?? Infinity])
    return { staged: [await files.stagePng(frame!.picture)], found: frame!.moment }
  },
  async run({ input, rows, staged, found: moment, place, now }) {
    const video = await existing(rows, 'results', input.resultId)
    // Like a picture put straight into a Port, it belongs to no Node. Only the name of a file has an ending.
    const named = { kind: 'image', name: `${video.origin === 'file' ? parse(video.name).name : video.name} frame`.trim() } as const
    const id = await idFor(rows, 'results', input.id)
    await rows.insert('results', {
      ...named, id, projectId: video.projectId, nodeId: '', runId: null, jobId: null, practice: false, status: 'kept', origin: 'file',
      ...(await place(staged[0]!, video.projectId, named)), cameFrom: { resultId: video.id, moment }, seed: 0, prompt: '',
      modelId: null, modelName: null, settings: null, credits: 0, madeFrom: null, createdAt: now, position: await rows.nextPosition(),
    })
    return { summary: `save a frame of ${video.name}`, result: { id, moment } }
  },
})
