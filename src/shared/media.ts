import type { Result } from './types'

/** What the window can show, by the ending the core gives a file. The core decides on that by the content, not by the name. */
export const MEDIA_TYPES: Readonly<Record<string, string>> = {
  png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', avif: 'image/avif', bmp: 'image/bmp', svg: 'image/svg+xml',
  mp4: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', mkv: 'video/x-matroska',
  glb: 'model/gltf-binary', gltf: 'model/gltf+json', obj: 'model/obj', stl: 'model/stl', ply: 'model/ply',
  mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', wav: 'audio/wav', flac: 'audio/flac', ogg: 'audio/ogg',
}

export const mediaType = (file: string): string | undefined => MEDIA_TYPES[file.slice(file.lastIndexOf('.') + 1).toLowerCase()]

const isOf = (type: 'video' | 'audio', file: string | null): boolean => file !== null && Boolean(mediaType(file)?.startsWith(`${type}/`))

/** What Chromium names as the reason why a video or sound failed, without what it adds from the file. */
export const MEDIA_FAILURES = [
  'HARDWARE_CONTEXT_RESET', 'INITIALIZATION_FAILED', 'COULD_NOT_RENDER', 'COULD_NOT_PARSE', 'DECODE', 'NETWORK', 'READ', 'ABORT', 'Format',
] as const
export type MediaFailure = (typeof MEDIA_FAILURES)[number]

/** What a video shows from one moment on, until its next frame. */
export interface Frame {
  /** When it begins, in seconds. */
  moment: number
  /** A PNG file, in the full size of the video. */
  picture: Uint8Array
}

/** Whether there is a video to play. The fake generator gives Video Nodes moving drawings instead, which are shown like pictures. */
export const isVideo = ({ file }: Pick<Result, 'file'>): boolean => isOf('video', file)
/** The same for a sound. The fake generator gives Audio Nodes drawings of one. */
export const isSound = ({ file }: Pick<Result, 'file'>): boolean => isOf('audio', file)
/** Whether it is a picture, video or sound in a form the app does not know, such as bare samples. It was paid for, so it is kept. */
export const isUnknown = ({ kind, file }: Pick<Result, 'kind' | 'file'>): boolean => kind !== '3d' && file !== null && !mediaType(file)

/** The one it shows best comes first: with everything it is made of, then with colours, then only its shape. */
const FORMATS_3D = ['glb', 'gltf', 'obj', 'ply', 'stl'] as const
/** A format of 3D models that the window can show. The user can add others too, which programs such as Blender open. */
export type Format3d = (typeof FORMATS_3D)[number]

/** Those that only other programs open, the one that most of them do first. */
const OTHER_FORMATS_3D = ['fbx', 'usdz', 'usdc', 'usda', 'usd', 'vrm', 'dae', '3mf'] as const

/** What a file is called at the end, in small letters: "glb". */
export const endingOf = (file: string): string => /\.([^./\\]+)$/.exec(file)?.[1]!.toLowerCase() ?? ''

/** Those a file of the user may have at the end of its name. */
const ENDINGS = new Set([...Object.keys(MEDIA_TYPES), ...OTHER_FORMATS_3D, 'jpeg', 'm4v', 'm4b'])
/**
 * What a Result is called without the ending of a file. Only the user's own files have one. Copies and saved frames count as such too, and
 * may have a dot in the name, such as "Dr. No".
 */
export function titleOf({ name, origin }: Pick<Result, 'name' | 'origin'>): string {
  const ending = endingOf(name)
  return (origin === 'file' && ENDINGS.has(ending) && name.slice(0, -ending.length - 1)) || name
}

/**
 * Which of the files of one 3D model is shown: the one with the lowest number, and of several the first. `Infinity` for a file that is no
 * model, such as a texture. The window cannot read one that is compressed.
 */
export function placeOfModel(file: string, isCompressed: boolean): number {
  const place = ([...FORMATS_3D, ...OTHER_FORMATS_3D] as string[]).indexOf(endingOf(file))
  if (place < 0) return Infinity
  // Between the last one the window shows and the first it does not.
  return isCompressed ? FORMATS_3D.length - 0.5 : place
}

/** The one of these files that is shown, by their `placeOfModel`. The first if none is a model, and none if there are none. */
export const firstModel = <File>(files: File[], placeOf: (file: File) => number): File | undefined =>
  files.reduce<File | undefined>((best, each) => (best === undefined || placeOf(each) < placeOf(best) ? each : best), undefined)

/** `null` for a Result that is no 3D model, or one the window cannot show. */
export const format3d = ({ kind, file }: Pick<Result, 'kind' | 'file'>): Format3d | null =>
  (kind === '3d' && FORMATS_3D.find((format) => file?.toLowerCase().endsWith(`.${format}`))) || null

/** Whether it only stands for a 3D model. Those made without Higgsfield are all the same cube, or have no file at all. */
export const isPlaceholder = ({ kind, practice }: Pick<Result, 'kind' | 'practice'>): boolean => kind === '3d' && practice

/** What Blender can import, in each version since 3.6. `importIntoBlender.py` says how. */
export const FORMATS_OF_BLENDER = ['glb', 'gltf', 'obj', 'stl', 'ply', 'fbx', 'usd', 'usda', 'usdc', 'usdz'] as const
export const opensInBlender = (result: Pick<Result, 'kind' | 'file' | 'practice'>): boolean =>
  result.kind === '3d' && !isPlaceholder(result) && FORMATS_OF_BLENDER.some((format) => result.file?.toLowerCase().endsWith(`.${format}`))
