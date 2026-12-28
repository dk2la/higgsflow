import { mediaUrl, type DrawnPictures, type PicturesToDraw } from '../../shared/connection'
import { useCopy } from './copy'
import { framesOf } from './videos'

/** Draws what the core asked for. */
export async function drawPictures({ resultId, moments }: PicturesToDraw): Promise<DrawnPictures> {
  const result = useCopy.getState().rows?.results.find(({ id }) => id === resultId)
  const name = result ? `"${result.name}"` : 'this video'
  const frames = await framesOf(mediaUrl(resultId), moments)
  if (frames === 'unplayable') return { ok: false, reason: `This Mac cannot play ${name}, so it gives no frames.` }
  if (frames === 'unreadable') return { ok: false, reason: `This Mac cannot read this frame of ${name}. Try another one.` }
  return { ok: true, pictures: frames }
}
