import { freshUrl, mediaUrl } from '../../shared/connection'
import type { Looks, Picture, Seen, SeenInPage } from '../../shared/looks'
import type { SoundShape } from '../../shared/sounds'
import { library, sourceOf } from './pictures3d'
import { shapeOf } from './sounds'
import { Damaged, NotNow, sizeWithin, tryAgain, videoFrames } from './videos'

/**
 * The page in which Agents see the files of Results. It is no window and nobody sees it: `src/main/looks.ts` opens one for each look
 * and closes it afterwards. It has nothing of the user's, not even the rest of the app, and gets only what it is asked for.
 */

/** Why there is nothing to see, as a sentence for an Agent. Everything else that goes wrong is an error of the app. */
class CannotSee extends Error {}

const DAMAGED = 'The file of this Result cannot be read. It may be damaged.'
const NOT_NOW = 'This file could not be read just now, although it may be fine. Try again, or another moment if it is a video.'

const asPicture = async (content: Blob): Promise<Picture> => ({ content: new Uint8Array(await content.arrayBuffer()), mimeType: content.type })

const looks: Looks = {
  /** Of any kind the window can show, turned the way a camera held it. */
  async picture({ id }, longest) {
    const image = new Image()
    image.crossOrigin = 'anonymous' // or what is drawn could not be read
    const isLoaded = await new Promise<boolean>((resolve) => {
      image.addEventListener('load', () => resolve(true))
      image.addEventListener('error', () => resolve(false))
      image.src = mediaUrl(id)
    })
    if (!isLoaded) throw new CannotSee('The file of this Result cannot be read as a picture. It may be damaged.')
    const [width, height] = sizeWithin(longest, image.naturalWidth, image.naturalHeight)
    const canvas = new OffscreenCanvas(width, height)
    const context = canvas.getContext('2d')!
    context.imageSmoothingQuality = 'high'
    context.drawImage(image, 0, 0, width, height)
    return asPicture(await canvas.convertToBlob({ type: 'image/webp', quality: 0.9 }))
  },

  async video({ id }, wanted, longest) {
    const seen = await videoFrames(freshUrl(id), wanted, longest)
    if (seen === 'damaged') throw new Damaged()
    if (seen === 'unplayable') throw new CannotSee('This Mac cannot play this video, so it gives no frames.')
    const frames = await Promise.all(seen.frames.map(async ({ moment, content }) => ({ moment, ...(await asPicture(content)) })))
    return { ...seen, frames }
  },

  async model3d(result, views, size) {
    const source = sourceOf(result)
    if (!source) throw new CannotSee('HiggsFlow cannot show 3D models in this format, so there is no picture of it. The user can open the file in another program.')
    const { drawModel, CardFailed } = await library()
    try {
      const { pictures, ...facts } = await drawModel(source, views, size, 'image/webp')
      return { ...facts, pictures: await Promise.all(pictures.map(asPicture)) }
    } catch (error) {
      if (error instanceof CardFailed) throw error
      throw new CannotSee('HiggsFlow cannot show this 3D model. Its file may be damaged, or need something HiggsFlow does not have. The user can try it in another program.')
    }
  },

  async sound({ id }) {
    const shape = await tryAgain(() => shapeOf(freshUrl(id)))
    if (!shape) throw new CannotSee('This Mac cannot play this sound, so its length is not known.')
    return (JSON.parse(await shape.text()) as SoundShape).length
  },
}

/** For the main process, which has no other way to tell a sentence from an error. */
async function look<What extends keyof Looks>(what: What, asked: Parameters<Looks[What]>): Promise<SeenInPage<What>> {
  try {
    const see = looks[what] as (...asked: Parameters<Looks[What]>) => Promise<Seen<What>>
    return { ok: true, seen: await see(...asked) }
  } catch (error) {
    if (error instanceof CannotSee) return { ok: false, reason: error.message }
    if (error instanceof Damaged) return { ok: false, reason: DAMAGED }
    if (error instanceof NotNow) return { ok: false, reason: NOT_NOW, notNow: { code: error.code, reason: error.reason } }
    throw error
  }
}
Object.assign(window, { look })
