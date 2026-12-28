import type { Kind } from './types'

/** What things are called wherever somebody reads of them. */

/** Also what a Node is called that has no name of its own. */
export const KIND_NAMES: Record<Kind, string> = { text: 'Text', image: 'Image', video: 'Video', audio: 'Audio', '3d': '3D' }
/** "an Image Node". */
export const aNodeOf = (kind: Kind): string => `${/^[AEIOU]/.test(KIND_NAMES[kind]) ? 'an' : 'a'} ${KIND_NAMES[kind]} Node`

/** What such a Node holds. None begins with a vowel. */
export const THINGS: Record<Kind, [one: string, several: string]> = {
  text: ['text', 'texts'], image: ['picture', 'pictures'], video: ['video', 'videos'], audio: ['sound', 'sounds'], '3d': ['3D model', '3D models'],
}
/** "a picture". */
export const aThingOf = (kind: Kind): string => `a ${THINGS[kind][0]}`

export const UNTITLED = 'Untitled project'
/** What a Project is called, also one without a name. */
export const projectName = (name: string): string => name.trim() || UNTITLED
