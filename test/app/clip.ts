import { readFile } from 'node:fs/promises'
import type { Page } from 'playwright'

/** Which frame of `clip.mp4` a picture or video on the page shows. */
export const frameOf = (page: Page, selector: string): Promise<number> => page.locator(selector).evaluate(async (element) => {
  let shown = element as HTMLVideoElement | HTMLImageElement
  if (shown instanceof HTMLImageElement) {
    // Only what was opened this way may be read.
    const { src } = shown
    shown = Object.assign(new Image(), { crossOrigin: 'anonymous', src })
    await shown.decode()
  }
  const canvas = new OffscreenCanvas(160, 90)
  const context = canvas.getContext('2d')!
  context.drawImage(shown, 0, 0, 160, 90)
  return Array.from({ length: 8 }, (_, bit) => (context.getImageData(bit * 20 + 10, 20, 1, 1).data[0]! > 128 ? 2 ** bit : 0)).reduce((sum, value) => sum + value, 0)
})

/** What the file of a saved frame of `clip.mp4` holds. `colour` names that of the lower half if it is exactly the one the video was made with. */
export async function savedFrame(page: Page, path: string) {
  const { below, ...rest } = await page.evaluate(async (base64) => {
    const bytes = Uint8Array.from(atob(base64), (letter) => letter.charCodeAt(0))
    const image = await createImageBitmap(new Blob([bytes], { type: 'image/png' }))
    const context = new OffscreenCanvas(image.width, image.height).getContext('2d')!
    context.drawImage(image, 0, 0)
    const at = (x: number, y: number) => [...context.getImageData(x, y, 1, 1).data]
    const frame = Array.from({ length: 8 }, (_, bit) => (at(bit * 20 + 10, 20)[0]! > 128 ? 2 ** bit : 0)).reduce((sum, value) => sum + value, 0)
    return { size: [image.width, image.height], frame, below: at(80, 70) }
  }, (await readFile(path)).toString('base64'))
  // The video itself is that much off, because it is compressed.
  const is = (colour: number[]) => below.every((value, index) => Math.abs(value - colour[index]!) <= 2)
  return { ...rest, colour: is([255, 0, 0, 255]) ? 'red' : is([0, 0, 255, 255]) ? 'blue' : below }
}
