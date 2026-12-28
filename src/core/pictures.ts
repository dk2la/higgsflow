import type { Frame } from '../shared/media'

/** Draws what only a window can show. Handed to the core from outside. Rejects with a `Refusal` that says why there is no picture. */
export interface Pictures {
  /** The frame a video Result shows at each of these moments, given in seconds, in this order. After its end that is the last one. */
  ofVideo(resultId: string, moments: number[]): Promise<Frame[]>
}

export const NO_PICTURES: Pictures = {
  ofVideo: () => Promise.reject(new Error('This core was given nothing to draw with')),
}
