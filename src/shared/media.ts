import type { Result } from './types'

/** What the window can show, by the ending the core gives a file. The core decides on that by the content, not by the name. */
export const MEDIA_TYPES: Readonly<Record<string, string>> = {
  png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', avif: 'image/avif', bmp: 'image/bmp', svg: 'image/svg+xml',
  mp4: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm',
}

export const mediaType = (file: string): string | undefined => MEDIA_TYPES[file.slice(file.lastIndexOf('.') + 1).toLowerCase()]

/** What a video shows from one moment on, until its next frame. */
export interface Frame {
  /** When it begins, in seconds. */
  moment: number
  /** A PNG file, in the full size of the video. */
  picture: Uint8Array
}

/** Whether there is a video to play. The fake generator gives Video Nodes moving drawings instead, which are shown like pictures. */
export const isVideo = ({ file }: Pick<Result, 'file'>): boolean => file !== null && Boolean(mediaType(file)?.startsWith('video/'))
