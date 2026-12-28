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
  const video = document.createElement('video')
  video.crossOrigin = 'anonymous' // or its pictures could not be read
  video.muted = true
  video.preload = 'auto'
  video.src = src
  await happens(video, 'loadeddata')
  // One whose pictures cannot be read, but its sound can, opens without a size.
  if (!video.error && video.videoWidth) return video
  const { error } = video
  closeVideo(video)
  return error?.message.includes('COULD_NOT_OPEN') ? 'damaged' : 'unplayable'
}

/** Gives back the memory it takes at once. */
export function closeVideo(video: HTMLMediaElement): void {
  video.pause()
  video.removeAttribute('src')
  video.load()
}

/** The event, or an error instead. */
const happens = (video: HTMLVideoElement, event: string): Promise<void> => new Promise((done) => {
  video.addEventListener(event, () => done(), { once: true })
  video.addEventListener('error', () => done(), { once: true })
})

/** The first frame, small. `null` if this Mac cannot play the video, or its file is not there. */
export async function stillOf(src: string): Promise<Blob | null> {
  const video = await openVideo(src)
  if (typeof video === 'string') return null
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
 * `unreadable` if it opens, but not all of them can be reached.
 */
export async function framesOf(src: string, moments: number[]): Promise<Frame[] | 'unplayable' | 'unreadable'> {
  const video = await openVideo(src)
  if (typeof video === 'string') return 'unplayable'
  try {
    const frames: Frame[] = []
    for (const each of moments) {
      // Right where a frame begins, the one before it may be shown.
      video.currentTime = Math.min(each + 0.001, THE_END)
      await happens(video, 'seeked')
      if (video.error) return 'unreadable'
      const { moment, canvas } = pictureOf(video)
      const file = await canvas.convertToBlob({ type: 'image/png' })
      frames.push({ moment, picture: new Uint8Array(await file.arrayBuffer()) })
    }
    return frames
  } finally {
    closeVideo(video)
  }
}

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

/** Whether a video plays to its end. One that was cut short may begin well. */
export async function playsToTheEnd(video: HTMLVideoElement): Promise<boolean> {
  // A recording may not say how long it is.
  if (!Number.isFinite(video.duration)) return true
  video.currentTime = Math.max(0, video.duration - 0.1)
  void video.play().catch(() => {})
  await happens(video, 'ended')
  return !video.error
}
