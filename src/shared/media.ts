import type { Result } from './types'

/** What the window can show, by the ending the core gives a file. The core decides on that by the content, not by the name. */
export const MEDIA_TYPES: Readonly<Record<string, string>> = {
  png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', avif: 'image/avif', bmp: 'image/bmp', svg: 'image/svg+xml',
  mp4: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm',
  glb: 'model/gltf-binary', gltf: 'model/gltf+json', obj: 'model/obj', stl: 'model/stl', ply: 'model/ply',
}

export const mediaType = (file: string): string | undefined => MEDIA_TYPES[file.slice(file.lastIndexOf('.') + 1).toLowerCase()]

/** Whether there is a video to play. The fake generator gives Video Nodes moving drawings instead, which are shown like pictures. */
export const isVideo = ({ file }: Pick<Result, 'file'>): boolean => file !== null && Boolean(mediaType(file)?.startsWith('video/'))

const FORMATS_3D = ['glb', 'gltf', 'obj', 'stl', 'ply'] as const
/** A format of 3D models that the window can show. The user can add others too, which programs such as Blender open. */
export type Format3d = (typeof FORMATS_3D)[number]

/** `null` for a Result that is no 3D model, or one the window cannot show. */
export const format3d = ({ kind, file }: Pick<Result, 'kind' | 'file'>): Format3d | null =>
  (kind === '3d' && FORMATS_3D.find((format) => file?.toLowerCase().endsWith(`.${format}`))) || null

/** Whether it only stands for a 3D model: the fake generator makes the same cube each time, and Results of the prototype have no file. */
export const isPlaceholder = ({ kind, origin, file }: Pick<Result, 'kind' | 'origin' | 'file'>): boolean => kind === '3d' && (origin === 'generated' || !file)
