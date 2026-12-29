import type { FramesToSee } from '../../shared/looks'
import { MEDIA_FAILURES, type Frame, type MediaFailure } from '../../shared/media'
import { Frames, rest, THE_END } from './frames'

/** What the window can do with a video that is not on the screen. What plays it also gives its pictures. */

/** The longer side of a still picture: enough for a Node, also zoomed in. */
const STILL_SIZE = 640

/**
 * A video or sound did not open, or gave no frame, and nothing says that it is to blame. It may be fine: the graphics card can fail, and
 * the computer can have too much to do. So this is never remembered about a file.
 */
export class NotNow extends Error {
  /** The number of the error of the element, if there was one. */
  readonly code?: number
  readonly reason?: MediaFailure

  constructor(message: string, media?: HTMLMediaElement) {
    const error = media?.error
    super(message)
    this.code = error?.code
    this.reason = MEDIA_FAILURES.find((each) => error?.message.includes(each))
  }
}

/** The file of a video or sound is cut short, or something else. */
export class Damaged extends Error {}

/** How often something is tried that fails without a reason in the file, and how long the graphics card gets to come back. */
const MOST_TRIES = 3
const REST_MS = 500

/** `work` hears which try it is. Only this kind of error is worth another one. */
export async function tryAgain<Outcome>(work: (tries: number) => Promise<Outcome>, most = MOST_TRIES, passing: new (message: string) => Error = NotNow): Promise<Outcome> {
  for (let tries = 1; ; tries++) {
    try {
      return await work(tries)
    } catch (error) {
      if (!(error instanceof passing) || tries === most) throw error
    }
    await rest(REST_MS)
  }
}

/** Why a file does not open. `damaged` is one that is cut short or something else, `unplayable` one that may be fine but is of a kind this Mac cannot play. */
type NotOpened = 'damaged' | 'unplayable'

/** Opens a video as far as its first frame, which is there then. Whoever opens one closes it. */
export const openVideo = (src: string): Promise<HTMLVideoElement | NotOpened> => tryAgain(() => openVideoOnce(src))
/** The same for a sound, which is tried only once. */
export const openSound = (src: string): Promise<HTMLAudioElement | NotOpened> => openMedia(document.createElement('audio'), src)

async function openVideoOnce(src: string): Promise<HTMLVideoElement | NotOpened> {
  const video = await openMedia(document.createElement('video'), src)
  if (typeof video === 'string') return video
  // One whose pictures cannot be read, but its sound can, opens without a size.
  const hasPictures = video.videoWidth > 0
  if (hasPictures && await new Frames(video).arrived()) return video
  const failed = new NotNow('A video gave no first frame', video)
  closeMedia(video)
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
  closeMedia(media)
  if (message.includes('COULD_NOT_OPEN')) return 'damaged'
  if (/NO_SUPPORTED_STREAMS|NOT_SUPPORTED/.test(message)) return 'unplayable'
  throw failed
}

/** Gives back the memory a video or sound takes at once. */
export function closeMedia(media: HTMLMediaElement): void {
  media.pause()
  media.removeAttribute('src')
  media.load()
}

/** The event, or an error instead. */
export const happens = (media: HTMLMediaElement, event: string): Promise<void> => new Promise((done) => {
  media.addEventListener(event, () => done(), { once: true })
  media.addEventListener('error', () => done(), { once: true })
})

/** The first frame, small. `null` if this Mac cannot play the video. It is tried only once. */
export async function stillOf(src: string): Promise<Blob | null> {
  const video = await openVideoOnce(src)
  if (video === 'unplayable') return null
  if (video === 'damaged') throw new Damaged('A video is damaged')
  try {
    return await pictureOf(video, STILL_SIZE).canvas.convertToBlob({ type: 'image/webp', quality: 0.85 })
  } finally {
    closeMedia(video)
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
      const { moment, canvas } = await pictureAt(video, frames, each)
      const file = await canvas.convertToBlob({ type: 'image/png' })
      pictures.push({ moment, picture: new Uint8Array(await file.arrayBuffer()) })
    }
    return pictures
  } finally {
    closeMedia(video)
  }
})

/**
 * How long a video is, whether there is a sound with it, and some of its frames as small pictures: each once, although a part may
 * have fewer than were asked for. Where they are is known only once it was opened, so this spreads them. Rejects like `framesOf`.
 */
export const videoFrames = (
  src: string, { from, to, most }: FramesToSee, longest: number,
): Promise<{ length: number; hasSound: boolean; frames: { moment: number; content: Blob }[] } | NotOpened> => tryAgain(async () => {
  const video = await openVideoOnce(src)
  if (typeof video === 'string') return video
  try {
    const frames = new Frames(video)
    const isInside = to !== null && to < video.duration && Number.isFinite(video.duration)
    // Some turn out to be longer than they said once their end was seen, and one that was written while it was recorded does not say it before.
    if (!isInside) await pictureAt(video, frames, THE_END, longest)
    const length = Number.isFinite(video.duration) ? video.duration : video.currentTime
    const hasSound = (video as HTMLVideoElement & { captureStream(): MediaStream }).captureStream().getAudioTracks().length > 0
    const [first, last] = [from, to ?? length].map((moment) => Math.min(moment, length)) as [number, number]
    const pictures: { moment: number; content: Blob }[] = []
    for (let index = 0; index < most; index++) {
      const { moment, canvas } = await pictureAt(video, frames, first + (most > 1 ? ((last - first) * index) / (most - 1) : 0), longest)
      if (moment !== pictures.at(-1)?.moment) pictures.push({ moment, content: await canvas.convertToBlob({ type: 'image/webp', quality: 0.85 }) })
    }
    return { length, hasSound, frames: pictures }
  } finally {
    closeMedia(video)
  }
})

/** The frame of a video at this moment, when it begins, and never another one instead. */
async function pictureAt(video: HTMLVideoElement, frames: Frames, at: number, longest?: number): Promise<ReturnType<typeof pictureOf>> {
  const shown = await frames.at(at)
  if (!shown) throw new NotNow('A frame of a video did not come', video)
  const picture = pictureOf(video, longest)
  if (picture.moment !== shown.begins) throw new NotNow('A video gave another frame', video)
  return picture
}

/** The size something has when its longer side is at most this many pixels. It never gets larger. */
export function sizeWithin(longest: number, width: number, height: number): [width: number, height: number] {
  const scale = Math.min(1, longest / Math.max(width, height))
  return [Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale))]
}

/** The frame a video shows and when it begins, in its full size unless that is too large. */
function pictureOf(video: HTMLVideoElement, longest = Infinity): { moment: number; canvas: OffscreenCanvas } {
  const [width, height] = sizeWithin(longest, video.videoWidth, video.videoHeight)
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
