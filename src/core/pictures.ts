import type { Frame } from '../shared/media'
import type { PictureSize, View3d } from '../shared/view3d'

/** Draws what only a window can show. Handed to the core from outside. Rejects with a `Refusal` that says why there is no picture. */
export interface Pictures {
  /** The frame a video Result shows at each of these moments, given in seconds, in this order. After its end that is the last one. */
  ofVideo(resultId: string, moments: number[]): Promise<Frame[]>
  /** A PNG file of a 3D Result for each of these views, in this order. */
  of3d(resultId: string, views: View3d[], size: PictureSize): Promise<Uint8Array[]>
}

const nothing = () => Promise.reject(new Error('This core was given nothing to draw with'))
export const NO_PICTURES: Pictures = { ofVideo: nothing, of3d: nothing }
