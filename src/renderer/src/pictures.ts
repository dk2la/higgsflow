import { mediaUrl, type DrawnPictures, type PicturesToDraw } from '../../shared/connection'
import { noteError } from '../../shared/errorNotes'
import type { Result } from '../../shared/types'
import { useCopy } from './copy'
import { drawViews } from './pictures3d'
import { framesOf } from './videos'

/** Draws what the core asked for. */
export function drawPictures(wanted: PicturesToDraw): Promise<DrawnPictures> {
  const { resultId } = wanted
  const result = useCopy.getState().rows?.results.find(({ id }) => id === resultId)
  return 'views' in wanted ? drawViews(result, wanted.views, wanted.size) : drawFrames(resultId, result, wanted.moments)
}

async function drawFrames(resultId: string, result: Result | undefined, moments: number[]): Promise<DrawnPictures> {
  const name = result ? `"${result.name}"` : 'this video'
  const frames = await framesOf(mediaUrl(resultId), moments).catch((error: unknown) => {
    noteError('A picture was not drawn', error)
    throw error
  })
  if (frames === 'unplayable') return { ok: false, reason: `This Mac cannot play ${name}, so it gives no frames.` }
  if (frames === 'unreadable') return { ok: false, reason: `This Mac cannot read this frame of ${name}. Try another one.` }
  return { ok: true, pictures: frames }
}
