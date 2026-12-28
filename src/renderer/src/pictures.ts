import { mediaUrl, type DrawnPictures, type PicturesToDraw } from '../../shared/connection'
import { noteError } from '../../shared/errorNotes'
import { useCopy } from './copy'
import { framesOf } from './videos'

/** Draws what the core asked for. */
export async function drawPictures({ resultId, moments }: PicturesToDraw): Promise<DrawnPictures> {
  const result = useCopy.getState().rows?.results.find(({ id }) => id === resultId)
  const name = result ? `"${result.name}"` : 'this video'
  const frames = await framesOf(mediaUrl(resultId), moments).catch((error: unknown) => {
    noteError('A picture was not drawn', error)
    throw error
  })
  if (frames === 'unplayable') return { ok: false, reason: `This Mac cannot play ${name}, so it gives no frames.` }
  if (frames === 'unreadable') return { ok: false, reason: `This Mac cannot read this frame of ${name}. Try another one.` }
  return { ok: true, pictures: frames }
}
