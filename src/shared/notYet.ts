import type { MediaKind } from './types'

/** The kinds of Nodes for which nothing is really generated yet, in words. #165 is about sounds, #169 about 3D. */
const KINDS_NOT_YET: Partial<Record<MediaKind, string>> = { audio: 'sounds', '3d': '3D models' }

/** Why something of this kind cannot really be generated in this version, or `null`. Its price is known all the same. */
export function notYet(kind: MediaKind): string | null {
  const things = KINDS_NOT_YET[kind]
  return things ? `HiggsFlow cannot generate ${things} yet.` : null
}
