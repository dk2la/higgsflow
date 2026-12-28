import type { MediaFailure } from './media'
import type { Result } from './types'
import type { PictureSize, View3d } from './view3d'

/** All there has to be known of a Result to look at its file. */
export type SeenResult = Pick<Result, 'id' | 'kind' | 'file' | 'parts'>

/** In a form every Agent takes. */
export interface Picture {
  content: Uint8Array
  mimeType: string
}

/** Frames spread evenly from one moment of a video to another, both in seconds. `null` is its end, and so is all that comes after. */
export interface FramesToSee {
  from: number
  to: number | null
  /** Fewer come from a part that has fewer. */
  most: number
}
export interface SeenVideo {
  /** In seconds. */
  length: number
  /** Whether there is a sound with it that this Mac can play. */
  hasSound: boolean
  /** Each once and in their order, with the moment in seconds at which it begins. */
  frames: (Picture & { moment: number })[]
}
export interface Seen3d {
  faces: number
  /** Whether the model names files that did not come with it. It is then shown without them. */
  isIncomplete: boolean
  /** One for each view. */
  pictures: Picture[]
}

/**
 * What an Agent gets to see of the file of a Result. All sizes are in pixels, and a picture is never made larger than it is. Each
 * rejects with a `Refusal` that says why there is nothing to see.
 */
export interface Looks {
  picture(result: SeenResult, longest: number): Promise<Picture>
  video(result: SeenResult, frames: FramesToSee, longest: number): Promise<SeenVideo>
  model3d(result: SeenResult, views: View3d[], size: PictureSize): Promise<Seen3d>
  /** Its length, in seconds. */
  sound(result: SeenResult): Promise<number>
}
export type Seen<What extends keyof Looks> = Awaited<ReturnType<Looks[What]>>

/** What the page that looks answers the main process. */
export type SeenInPage<What extends keyof Looks> =
  | { ok: true; seen: Seen<What> }
  /** A sentence for the Agent. `notNow` if the file may be fine, with what is known about it for the error notes. */
  | { ok: false; reason: string; notNow?: { code?: number; reason?: MediaFailure } }
