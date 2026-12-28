import type { ContentBlock } from '@modelcontextprotocol/server'
import { z } from 'zod'
import { checkInput, Refusal, view3d } from '../core'
import type { Rows } from '../shared/changes'
import type { FramesToSee, Looks, Picture, SeenResult } from '../shared/looks'
import { isPlaceholder, mediaType } from '../shared/media'
import { voiceIn } from '../shared/runs'
import type { MediaKind } from '../shared/types'
import { FIRST_VIEW } from '../shared/view3d'
import { MOST_BYTES, nameOf, partOf } from './size'
import { goOnFrom, inJson, type CoreForAgents, type Tool } from './tool'

/** Most of Claude's Models make a larger picture smaller before they look at it, so more would only take longer. */
const LONGEST = 1568
/** An Agent pays for pictures with what it can take in. All frames together, and all sides, take about as much as one large picture. */
const FRAMES = 6
const FRAME = 640
const SIDE = 512
/** For one side alone. */
const LARGE_SIDE = 1024
const SIDES = Object.entries({ front: 0, left: 90, back: 180, right: 270 })

const CALLED: Record<MediaKind, string> = { image: 'a picture', video: 'a video', audio: 'a sound', '3d': 'a 3D model' }

const moment = z.number().min(0, 'A video has no moments before 0.').optional()
const input = z.strictObject({
  id: z.string().describe('The id of the Result.'),
  moment: moment.describe('Only for a video: a moment in seconds. Shows the one frame that is there then, large enough for details.'),
  from: moment.describe('Only for a video: where the part to look at begins, in seconds. Left out, at its start.'),
  to: moment.describe('Only for a video: where that part ends, in seconds. Left out, at its end.'),
  view: view3d.optional().describe('Only for a 3D model: shows it from this one side, larger.'),
  textFrom: goOnFrom.optional().describe('Only for a sound whose text did not fit: where to go on, as the answer before said. Gives only text.'),
})
type Input = z.output<typeof input>
const ONLY_FOR: Record<Exclude<keyof Input, 'id'>, MediaKind> = { moment: 'video', from: 'video', to: 'video', view: '3d', textFrom: 'audio' }

/** By its file: a placeholder on a Video Node is a drawing. */
function whatIs({ file, kind }: { file: string | null; kind: MediaKind }): MediaKind {
  const [type] = (file && mediaType(file)?.split('/')) || []
  return type === 'image' || type === 'video' || type === 'audio' ? type : kind
}

/** The Result, if there is something to see and nothing of it is missing. */
async function whole(core: CoreForAgents, id: string): Promise<{ result: Rows['results']; voices: Rows['voices'][] }> {
  const { rows: { results, voices } } = await core.snapshot()
  const result = results.find((each) => each.id === id)
  if (!result) throw new Refusal('This Result no longer exists.')
  if (isPlaceholder(result)) throw new Refusal('This Result only stands for a 3D model. It was made for practice, so there is nothing to see.')
  const missing = (await core.missingFiles(result.projectId)).find(({ resultId }) => resultId === id)?.files ?? []
  if (!result.file || missing.includes(result.file)) throw new Refusal('The file of this Result is missing from the folder of its Project. Ask the user to put it back.')
  if (missing.length) throw new Refusal('Some files of this Result are missing from the folder of its Project. Ask the user to put them back.')
  return { result, voices }
}

const asImage = ({ content, mimeType }: Picture): ContentBlock => ({ type: 'image', data: Buffer.from(content).toString('base64'), mimeType })
/** Each picture comes after what it shows. */
const withPictures = (facts: object, pictures: [shows: object, picture: Picture][]): ContentBlock[] =>
  [...inJson(facts), ...pictures.flatMap(([shows, picture]) => [...inJson(shows), asImage(picture)])]

/** To the millisecond. The Action that saves a frame still finds the same one with it. */
const inSeconds = (seconds: number) => Math.round(seconds * 1000) / 1000

function framesToSee({ moment, from, to }: Input): FramesToSee {
  if (moment !== undefined) {
    if (from !== undefined || to !== undefined) throw new Refusal('Give either "moment", or "from" and "to".')
    return { from: moment, to: moment, most: 1 }
  }
  if (to !== undefined && to <= (from ?? 0)) throw new Refusal('Give a "to" that comes after "from".')
  return { from: from ?? 0, to: to ?? null, most: FRAMES }
}

async function lookAtVideo(looks: Looks, seen: SeenResult, asked: Input): Promise<ContentBlock[]> {
  const wanted = framesToSee(asked)
  const { length, hasSound, frames } = await looks.video(seen, wanted, wanted.most === 1 ? LONGEST : FRAME)
  return withPictures({ length: inSeconds(length), sound: hasSound }, frames.map((frame) => [{ moment: inSeconds(frame.moment) }, frame]))
}

async function lookAt3d(looks: Looks, seen: SeenResult, { view }: Input): Promise<ContentBlock[]> {
  const views = view ? [view] : SIDES.map(([, turn]) => ({ ...FIRST_VIEW, turn }))
  const size = view ? LARGE_SIDE : SIDE
  const { faces, isIncomplete, pictures } = await looks.model3d(seen, views, { width: size, height: size })
  const facts = { faces, ...(isIncomplete && { incomplete: 'Some files the model names did not come with it, so it may look different from what was meant.' }) }
  return withPictures(facts, pictures.map((picture, index) => {
    const shown = views[index]!
    return [view ?? { side: SIDES[index]![0], turn: shown.turn, tilt: shown.tilt }, picture]
  }))
}

/** Not every Agent can hear. The text is what the sound was made from, so with a voice it is what that says. */
async function lookAtSound(looks: Looks, seen: SeenResult, { textFrom }: Input, { prompt, settings }: Rows['results'], voices: Rows['voices'][]): Promise<ContentBlock[]> {
  const { part, next } = partOf(prompt, textFrom ?? 0, MOST_BYTES - 1000)
  const text = {
    ...(part && { text: part }),
    ...(next !== null && { moreText: `The text has ${prompt.length} characters. Ask again with textFrom ${next}.` }),
  }
  if (textFrom !== undefined) return inJson(text)
  const spoken = voiceIn(settings ?? {})
  // A Model with voices of its own has them as a setting, by their names.
  const voice = spoken === null ? settings?.voice : voices.find(({ id }) => id === spoken)?.name
  return inJson({ length: inSeconds(await looks.sound(seen)), ...text, ...(typeof voice === 'string' && { voice: nameOf({ name: voice }) }) })
}

/** By hand, because it answers with images too. Whatever a Result is, it answers with what an Agent can judge. */
export const lookAtResult: Tool = {
  name: 'look_at_result',
  description: 'Shows what a Result is like, kept or not. Look at Results to compare them and to keep the best. '
    + 'A picture is shown as it is. '
    + `A video gives its length, whether there is sound with it, and up to ${FRAMES} small frames spread over its length, each after its moment in seconds. Ask for a "moment" to see one frame large, or for a part. `
    + 'A 3D model gives its number of faces and is shown from its front, left, back and right. Ask for a "view" to see another side, larger. '
    + 'A sound gives its length in seconds and, if it was generated, the text it was made from, which its voice speaks if it has one. '
    + `No picture has a side longer than ${LONGEST} pixels, so do not judge by it how large or how sharp the file is. It changes nothing.`,
  input: z.toJSONSchema(input, { io: 'input' }),
  readOnly: true,
  async run(given, { core, signal, looks: until }) {
    const asked = checkInput({ input }, given)
    const { result, voices } = await whole(core, asked.id)
    const { id, kind, file, parts } = result
    const seen = { id, kind, file, parts }
    const looks = until(signal)
    const what = whatIs(result)
    for (const [field, only] of Object.entries(ONLY_FOR)) {
      if (asked[field as keyof Input] !== undefined && only !== what) {
        throw new Refusal(`"${field}" is only for ${CALLED[only]}, and this Result is ${CALLED[what]}.`)
      }
    }
    if (what === 'image') return [asImage(await looks.picture(seen, LONGEST))]
    if (what === 'video') return lookAtVideo(looks, seen, asked)
    return what === '3d' ? lookAt3d(looks, seen, asked) : lookAtSound(looks, seen, asked, result, voices)
  },
}
