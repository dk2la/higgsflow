import { z } from 'zod'
import { checkInput, Refusal } from '../core'
import { mediaType } from '../shared/media'
import type { Kind } from '../shared/types'
import type { Tool } from './tool'

/**
 * Draws the file of a Result that is a picture, its longer side at most this many pixels, in a form every Agent takes. Handed to
 * the server from outside. Rejects with a `Refusal` if the file cannot be read.
 */
export type DrawPicture = (resultId: string, longest: number) => Promise<{ content: Uint8Array; mimeType: string }>

/** Most of Claude's Models make a larger picture smaller before they look at it, so more would only take longer. */
const LONGEST = 1568

const CALLED: Record<Kind, string> = { text: 'a text', image: 'a picture', video: 'a video', audio: 'a sound', '3d': 'a 3D model' }

const input = z.strictObject({ id: z.string().describe('The id of the Result.') })

/** By hand, because it answers with an image and not with JSON. Whatever a Result is, it answers with what an Agent can judge. */
export const lookAtResult: Tool = {
  name: 'look_at_result',
  description: `Shows a picture: a Result on a Node, kept or not. Look at them to compare Results and to keep the best. One with a side longer than ${LONGEST} pixels is made smaller, so do not judge by it how large or how sharp the file is.`,
  input: z.toJSONSchema(input, { io: 'input' }),
  readOnly: true,
  async run(given, { core, drawPicture }) {
    const { id } = checkInput({ input }, given)
    const result = (await core.snapshot()).rows.results.find((each) => each.id === id)
    if (!result) throw new Refusal('This Result no longer exists.')
    if (result.file && (await core.fileOf(id)) === null) throw new Refusal('The file of this Result is missing from the folder of its Project. Ask the user to put it back.')
    // By its file: a placeholder on a Video Node is a drawing.
    if (!(result.file && mediaType(result.file)?.startsWith('image/')) && result.kind !== 'image') {
      throw new Refusal(`This Result is ${CALLED[result.kind]}, and HiggsFlow can show Agents only pictures so far.`)
    }
    const { content, mimeType } = await drawPicture(id, LONGEST)
    return [{ type: 'image', data: Buffer.from(content).toString('base64'), mimeType }]
  },
}
