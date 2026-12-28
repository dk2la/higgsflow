import { freshUrl, type DrawnPictures, type PicturesToDraw } from '../../shared/connection'
import { noteError } from '../../shared/errorNotes'
import type { Result } from '../../shared/types'
import { useCopy } from './copy'
import { drawViews } from './pictures3d'
import { framesOf, NotNow } from './videos'

/** Draws what the core asked for. */
export function drawPictures(wanted: PicturesToDraw): Promise<DrawnPictures> {
  const { resultId } = wanted
  const result = useCopy.getState().rows?.results.find(({ id }) => id === resultId)
  return 'views' in wanted ? drawViews(result, wanted.views, wanted.size) : drawFrames(resultId, result, wanted.moments)
}

async function drawFrames(resultId: string, result: Result | undefined, moments: number[]): Promise<DrawnPictures> {
  const name = result ? `"${result.name}"` : 'this video'
  try {
    const frames = await framesOf(freshUrl(resultId), moments)
    if (frames === 'unplayable') return { ok: false, reason: `This Mac cannot play ${name}, so it gives no frames.` }
    return { ok: true, pictures: frames }
  } catch (error) {
    if (!(error instanceof NotNow)) {
      noteError('A picture was not drawn', error)
      throw error
    }
    noteError('A frame of a video could not be read', error, { reason: error.reason })
    return { ok: false, reason: `This frame of ${name} could not be read. Try again, or take another one.` }
  }
}
