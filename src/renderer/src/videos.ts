/** What the window can do with a video that is not on the screen. What plays it also gives its pictures. */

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
    const scale = Math.min(1, STILL_SIZE / Math.max(video.videoWidth, video.videoHeight))
    return await pictureOf(video, scale).convertToBlob({ type: 'image/webp', quality: 0.85 })
  } finally {
    closeVideo(video)
  }
}

/** The frame a video shows, in its full size unless scaled. */
export function pictureOf(video: HTMLVideoElement, scale = 1): OffscreenCanvas {
  const [width, height] = [video.videoWidth, video.videoHeight].map((side) => Math.max(1, Math.round(side * scale))) as [number, number]
  const canvas = new OffscreenCanvas(width, height)
  canvas.getContext('2d')!.drawImage(video, 0, 0, width, height)
  return canvas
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
