import { setTimeout as wait } from 'node:timers/promises'
import { WebContentsView } from 'electron'
import type { DrawPicture } from '../agents/pictures'
import { Refusal } from '../core'
import { MEDIA_SCHEME, mediaUrl } from '../shared/connection'

/** A picture that takes longer than this never comes. */
const PATIENCE_MS = 30_000

/** Empty, and may load nothing but the files of Results. */
const PAGE = `data:text/html,${encodeURIComponent(`<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${MEDIA_SCHEME}:">`)}`

/** Runs in the page, so it can use nothing from outside of itself. `null` if the file is no picture that can be shown. */
async function draw(url: string, longest: number): Promise<Uint8Array | null> {
  const image = new Image()
  image.crossOrigin = 'anonymous' // or what is drawn could not be read
  const isLoaded = await new Promise<boolean>((resolve) => {
    image.addEventListener('load', () => resolve(true))
    image.addEventListener('error', () => resolve(false))
    image.src = url
  })
  if (!isLoaded) return null
  const { naturalWidth, naturalHeight } = image
  const scale = Math.min(1, longest / Math.max(naturalWidth, naturalHeight))
  const [width, height] = [naturalWidth, naturalHeight].map((side) => Math.max(1, Math.round(side * scale))) as [number, number]
  const canvas = new OffscreenCanvas(width, height)
  const context = canvas.getContext('2d')!
  context.imageSmoothingQuality = 'high'
  context.drawImage(image, 0, 0, width, height)
  return new Uint8Array(await (await canvas.convertToBlob({ type: 'image/webp', quality: 0.9 })).arrayBuffer())
}

let last: Promise<unknown> = Promise.resolve()

/**
 * Draws a picture as the Board shows it: of any kind the window can show, turned the way a camera held it. Electron's own
 * `nativeImage` reads only PNG and JPEG and turns none. The main process has a page of its own for it, which needs no window and
 * is gone afterwards. One at a time, because each takes a process.
 */
export const drawPicture: DrawPicture = (resultId, longest) => {
  const drawn = last.then(() => drawInPage(resultId, longest))
  last = drawn.catch(() => {})
  return drawn
}

async function drawInPage(resultId: string, longest: number): ReturnType<DrawPicture> {
  // `offscreen` makes the page work as if it were seen. Otherwise its scripts would wait until it is.
  const { webContents: page } = new WebContentsView({ webPreferences: { offscreen: true, sandbox: true } })
  try {
    const content = await Promise.race([
      page.loadURL(PAGE).then(() => page.executeJavaScript(`(${draw.toString()})(${JSON.stringify(mediaUrl(resultId))}, ${longest})`) as ReturnType<typeof draw>),
      wait(PATIENCE_MS, 'too long' as const, { ref: false }),
    ])
    if (content === 'too long') throw new Refusal('The picture took too long to read. Try again.')
    if (!content) throw new Refusal('The file of this Result cannot be read as a picture. It may be damaged.')
    return { content, mimeType: 'image/webp' }
  } finally {
    page.close()
  }
}
