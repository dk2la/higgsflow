import type { Frame } from '../../shared/media'
import { Frames, rest } from './frames'

/** What the window can do with a video that is not on the screen. What plays it also gives its pictures. */

/** The longer side of a still picture: enough for a Node, also zoomed in. */
const STILL_SIZE = 640

/** What Chromium names as the reason for an error, without what it adds from the file. */
const REASONS = [
  'HARDWARE_CONTEXT_RESET', 'INITIALIZATION_FAILED', 'COULD_NOT_RENDER', 'COULD_NOT_PARSE', 'DECODE', 'NETWORK', 'READ', 'ABORT', 'Format',
] as const

/**
 * A video or sound did not open, or gave no frame, and nothing says that it is to blame. It may be fine: the graphics card can fail, and
 * the computer can have too much to do. So this is never remembered about a file.
 */
export class NotNow extends Error {
  /** The number of the error of the element, if there was one. */
  readonly code?: number
  readonly reason?: typeof REASONS[number]

  constructor(message: string, media?: HTMLMediaElement) {
    const error = media?.error
    super(message)
    this.code = error?.code
    this.reason = REASONS.find((each) => error?.message.includes(each))
  }
}

/** How often something is tried that fails without a reason in the file, and how long the graphics card gets to come back. */
const MOST_TRIES = 3
const REST_MS = 500

async function tryAgain<Outcome>(work: () => Promise<Outcome>): Promise<Outcome> {
  for (let tries = 1; ; tries++) {
    try {
      return await work()
    } catch (error) {
      if (!(error instanceof NotNow) || tries === MOST_TRIES) throw error
    }
    await rest(REST_MS)
  }
}

/** Why a file does not open. `damaged` is one that is cut short or something else, `unplayable` one that may be fine but is of a kind this Mac cannot play. */
type NotOpened = 'damaged' | 'unplayable'

/** Opens a video as far as its first frame, which is there then. Whoever opens one closes it. */
export const openVideo = (src: string): Promise<HTMLVideoElement | NotOpened> => tryAgain(() => openVideoOnce(src))
/** The same for a sound. */
export const openSound = (src: string): Promise<HTMLAudioElement | NotOpened> => tryAgain(() => openMedia(document.createElement('audio'), src))

async function openVideoOnce(src: string): Promise<HTMLVideoElement | NotOpened> {
  const video = await openMedia(document.createElement('video'), src)
  if (typeof video === 'string') return video
  // One whose pictures cannot be read, but its sound can, opens without a size.
  const hasPictures = video.videoWidth > 0
  if (hasPictures && await new Frames(video).arrived()) return video
  const failed = new NotNow('A video gave no first frame', video)
  closeVideo(video)
  if (hasPictures) throw failed
  return 'unplayable'
}

async function openMedia<Media extends HTMLMediaElement>(media: Media, src: string): Promise<Media | NotOpened> {
  media.crossOrigin = 'anonymous' // or its pictures could not be read
  media.muted = true
  media.preload = 'auto'
  media.src = src
  await happens(media, 'loadeddata')
  if (!media.error) return media
  const { message } = media.error
  const failed = new NotNow('A video or sound did not open', media)
  closeVideo(media)
  if (message.includes('COULD_NOT_OPEN')) return 'damaged'
  if (/NO_SUPPORTED_STREAMS|NOT_SUPPORTED/.test(message)) return 'unplayable'
  throw failed
}

/** Gives back the memory it takes at once. */
export function closeVideo(media: HTMLMediaElement): void {
  media.pause()
  media.removeAttribute('src')
  media.load()
}

/** The event, or an error instead. */
const happens = (media: HTMLMediaElement, event: string): Promise<void> => new Promise((done) => {
  media.addEventListener(event, () => done(), { once: true })
  media.addEventListener('error', () => done(), { once: true })
})

/** The first frame, small. `null` if this Mac cannot play the video. */
export async function stillOf(src: string): Promise<Blob | null> {
  const video = await openVideo(src)
  if (video === 'unplayable') return null
  if (video === 'damaged') throw new Error('A video is damaged')
  try {
    const scale = Math.min(1, STILL_SIZE / Math.max(video.videoWidth, video.videoHeight))
    return await pictureOf(video, scale).canvas.convertToBlob({ type: 'image/webp', quality: 0.85 })
  } finally {
    closeVideo(video)
  }
}

/**
 * The frames a video shows at these moments, in seconds, in its full size. They keep the colours the video was made from. The
 * screen may show it a little lighter, and a next clip that starts from such a picture would get lighter each time.
 * Rejects with `NotNow` if one of them cannot be reached, or if it is not certain which one it is: never another one instead.
 */
export const framesOf = (src: string, moments: number[]): Promise<Frame[] | 'unplayable'> => tryAgain(async () => {
  const video = await openVideoOnce(src)
  if (typeof video === 'string') return 'unplayable'
  try {
    const frames = new Frames(video)
    const pictures: Frame[] = []
    for (const each of moments) {
      const shown = await frames.at(each)
      if (!shown) throw new NotNow('A frame of a video did not come', video)
      const { moment, canvas } = pictureOf(video)
      if (moment !== shown.begins) throw new NotNow('A video gave another frame', video)
      const file = await canvas.convertToBlob({ type: 'image/png' })
      pictures.push({ moment, picture: new Uint8Array(await file.arrayBuffer()) })
    }
    return pictures
  } finally {
    closeVideo(video)
  }
})

/** The frame a video shows and when it begins, in its full size unless scaled. */
function pictureOf(video: HTMLVideoElement, scale = 1): { moment: number; canvas: OffscreenCanvas } {
  const [width, height] = [video.videoWidth, video.videoHeight].map((side) => Math.max(1, Math.round(side * scale))) as [number, number]
  const canvas = new OffscreenCanvas(width, height)
  // Not the element itself: of a video that is partly transparent it draws nothing.
  const frame = new VideoFrame(video)
  canvas.getContext('2d')!.drawImage(frame, 0, 0, width, height)
  frame.close()
  return { moment: frame.timestamp / 1e6, canvas }
}

/** Whether a video or sound plays to its end. One that was cut short may begin well. */
export async function playsToTheEnd(media: HTMLMediaElement): Promise<boolean> {
  // A recording may not say how long it is.
  if (!Number.isFinite(media.duration)) return true
  media.currentTime = Math.max(0, media.duration - 0.1)
  void media.play().catch(() => {})
  await happens(media, 'ended')
  return !media.error
}
