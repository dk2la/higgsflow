import { noteError } from '../../shared/errorNotes'
import type { FramesToSee } from '../../shared/looks'
import type { Frame } from '../../shared/media'

/** What the window can do with a video that is not on the screen. What plays it also gives its pictures. */

/** Longer than anything that is played, in seconds. */
export const THE_END = 1e6

/** The longer side of a still picture: enough for a Node, also zoomed in. */
const STILL_SIZE = 640

/**
 * Opens a video as far as its first frame. `damaged` is one that is cut short or no video at all, `unplayable` one that may be
 * fine but is of a kind this Mac cannot play. Whoever opens one closes it.
 */
export async function openVideo(src: string): Promise<HTMLVideoElement | 'damaged' | 'unplayable'> {
  const video = await openMedia(document.createElement('video'), src)
  // One whose pictures cannot be read, but its sound can, opens without a size.
  if (typeof video === 'string' || video.videoWidth) return video
  closeVideo(video)
  return 'unplayable'
}

/** The same for an element that also takes a sound. */
export async function openMedia<Media extends HTMLMediaElement>(media: Media, src: string): Promise<Media | 'damaged' | 'unplayable'> {
  media.crossOrigin = 'anonymous' // or its pictures could not be read
  media.muted = true
  media.preload = 'auto'
  media.src = src
  await happens(media, 'loadeddata')
  const { error } = media
  if (!error) return media
  closeVideo(media)
  return error.message.includes('COULD_NOT_OPEN') ? 'damaged' : 'unplayable'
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

/** The first frame, small. `null` if this Mac cannot play the video, or its file is not there. */
export async function stillOf(src: string): Promise<Blob | null> {
  const video = await openVideo(src)
  if (typeof video === 'string') return null
  try {
    return await pictureOf(video, STILL_SIZE).canvas.convertToBlob({ type: 'image/webp', quality: 0.85 })
  } finally {
    closeVideo(video)
  }
}

/**
 * The frames a video shows at these moments, in seconds, in its full size. They keep the colours the video was made from. The
 * screen may show it a little lighter, and a next clip that starts from such a picture would get lighter each time.
 * `unreadable` if it opens, but not all of them can be reached.
 */
export async function framesOf(src: string, moments: number[]): Promise<Frame[] | 'unplayable' | 'unreadable'> {
  const video = await openVideo(src)
  if (typeof video === 'string') return 'unplayable'
  try {
    const frames: Frame[] = []
    for (const each of moments) {
      if (!await goTo(video, each)) return 'unreadable'
      const { moment, canvas } = pictureOf(video)
      const file = await canvas.convertToBlob({ type: 'image/png' })
      frames.push({ moment, picture: new Uint8Array(await file.arrayBuffer()) })
    }
    return frames
  } finally {
    closeVideo(video)
  }
}

/**
 * How long a video is, whether there is a sound with it, and some of its frames as small pictures: each once, although a part may
 * have fewer than were asked for. Where they are is known only once it was opened, so this spreads them.
 */
export async function videoFrames(
  src: string, { from, to, most }: FramesToSee, longest: number,
): Promise<{ length: number; hasSound: boolean; frames: { moment: number; content: Blob }[] } | 'damaged' | 'unplayable' | 'unreadable'> {
  const video = await openVideo(src)
  if (typeof video === 'string') return video
  try {
    // One that was written while it was recorded does not say how long it is before its end was seen.
    if (!Number.isFinite(video.duration) && !await goTo(video, THE_END)) return 'unreadable'
    const length = Number.isFinite(video.duration) ? video.duration : video.currentTime
    const hasSound = (video as HTMLVideoElement & { captureStream(): MediaStream }).captureStream().getAudioTracks().length > 0
    const [first, last] = [from, to ?? length].map((moment) => Math.min(moment, length)) as [number, number]
    const frames: { moment: number; content: Blob }[] = []
    for (let index = 0; index < most; index++) {
      if (!await goTo(video, first + (most > 1 ? ((last - first) * index) / (most - 1) : 0))) return 'unreadable'
      const { moment, canvas } = pictureOf(video, longest)
      if (moment !== frames.at(-1)?.moment) frames.push({ moment, content: await canvas.convertToBlob({ type: 'image/webp', quality: 0.85 }) })
    }
    return { length, hasSound, frames }
  } finally {
    closeVideo(video)
  }
}

/** Has a video show the frame of this moment, or its last one. False if it cannot be read. */
async function goTo(video: HTMLVideoElement, moment: number): Promise<boolean> {
  // Right where a frame begins, the one before it may be shown.
  video.currentTime = Math.min(moment + 0.001, THE_END)
  await happens(video, 'seeked')
  if (video.error) noteError('A frame of a video could not be read', null, { code: video.error.code })
  return !video.error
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
