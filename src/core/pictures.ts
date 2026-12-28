import type { PictureSize, View3d } from '../shared/view3d'

/** Draws what only a window can show. Handed to the core from outside. Rejects with a `Refusal` that says why there is no picture. */
export interface Pictures {
  /** A PNG file of a 3D Result for each of these views, in this order. */
  of3d(resultId: string, views: View3d[], size: PictureSize): Promise<Uint8Array[]>
}

export const NO_PICTURES: Pictures = {
  of3d: () => Promise.reject(new Error('This core was given nothing to draw with')),
}
