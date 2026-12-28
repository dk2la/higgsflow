import { isEmpty } from './params'
import { takesAssets } from './ports'
import type { MediaKind } from './types'

/** The kinds of Nodes for which nothing is really generated yet, in words. #155 is about videos, #165 about sounds, #169 about 3D. */
const KINDS_NOT_YET: Partial<Record<MediaKind, string>> = { video: 'videos', audio: 'sounds', '3d': '3D models' }

/** #150 is about these. */
export const NO_REFERENCES_YET = 'HiggsFlow cannot send pictures to Higgsfield yet. Generate without references.'

/** Why a Run cannot really be generated in this version, or `null`. Its price is known all the same. */
export function notYet({ kind, settings }: { kind: MediaKind; settings: Record<string, unknown> }): string | null {
  const things = KINDS_NOT_YET[kind]
  if (things) return `HiggsFlow cannot generate ${things} yet.`
  return Object.entries(settings).some(([name, value]) => takesAssets(name) && !isEmpty(value)) ? NO_REFERENCES_YET : null
}
