import { readdir, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { crc32, deflateSync } from 'node:zlib'
import type { ElectronApplication, Page } from 'playwright'
import { beforeAll, expect, it } from 'vitest'
import { PNG } from '../core/helper'
import { boardShown, cardOf, newProfile, openApp, screenshot } from './open'
import { comeBack, doInWindow, fitBoard, newProject } from './steps'

/** Adds large pictures like a user, for which the app makes small ones. The steps share one window and depend on each other. */
let app: ElectronApplication
let page: Page
let profile: string
const node = crypto.randomUUID()
const errors: string[] = []

type Colour = [red: number, green: number, blue: number]
const RED: Colour = [200, 30, 30]
const BLUE: Colour = [30, 30, 200]

/** A picture of one colour, or one that moves from colour to colour. */
function pictureOf(width: number, height: number, ...colours: Colour[]): Buffer {
  const chunk = (type: string, ...parts: Buffer[]) => {
    const content = Buffer.concat([Buffer.from(type), ...parts])
    return Buffer.concat([numbers(content.length - 4), content, numbers(crc32(content))])
  }
  const numbers = (...all: number[]) => Buffer.concat(all.map((each) => { const four = Buffer.alloc(4); four.writeUInt32BE(each); return four }))
  let count = 0
  const frames = colours.flatMap((colour, index) => {
    const line = Buffer.concat([Buffer.of(0), Buffer.alloc(width * 3, Buffer.from(colour))])
    const content = deflateSync(Buffer.concat(Array<Buffer>(height).fill(line)))
    // For a tenth of a second, in place of what was there.
    const moves = colours.length > 1 ? [chunk('fcTL', numbers(count++, width, height, 0, 0), Buffer.of(0, 1, 0, 10, 0, 0))] : []
    return [...moves, index ? chunk('fdAT', numbers(count++), content) : chunk('IDAT', content)]
  })
  return Buffer.concat([
    PNG, chunk('IHDR', numbers(width, height), Buffer.of(8, 2, 0, 0, 0)),
    ...(colours.length > 1 ? [chunk('acTL', numbers(colours.length, 0))] : []), ...frames, chunk('IEND'),
  ])
}

async function add(name: string, content: Buffer) {
  await writeFile(join(profile, name), content)
  await cardOf(page, 'Fox').locator('input[type="file"]').last().setInputFiles(join(profile, name))
  await cardOf(page, 'Fox').locator(`.result img[alt="${name}"]`).waitFor()
}

/** How wide and high the picture is that is shown, and the colour in its middle. */
const shown = (place: string, name: string) => page.locator(`${place} img[alt="${name}"]`).evaluate(async (element) => {
  const image = element as HTMLImageElement
  // The page may not look into the picture itself, because it comes from elsewhere. With the same address the browser would forget the picture.
  const picture = await createImageBitmap(await (await fetch(`${image.src}${image.src.includes('?') ? '&' : '?'}look`)).blob())
  const context = new OffscreenCanvas(1, 1).getContext('2d')!
  context.drawImage(picture, picture.width / 2, picture.height / 2, 1, 1, 0, 0, 1, 1)
  const [red, , blue] = context.getImageData(0, 0, 1, 1).data
  return [image.naturalWidth, image.naturalHeight, red! > blue! ? 'red' : 'blue']
}).catch(() => null)

/** How large what is kept for each picture is, and when that was written. Nothing is in it for one whose file is best. */
async function kept(): Promise<{ size: number; at: number }[]> {
  const folder = join(profile, 'previews')
  const all = await Promise.all((await readdir(folder).catch(() => [])).map((name) => stat(join(folder, name))))
  return all.map(({ size, mtimeMs }) => ({ size, at: mtimeMs })).sort((a, b) => a.size - b.size)
}

async function launch() {
  ;({ app, page } = await openApp(profile, errors))
  await boardShown(page)
}

beforeAll(async () => {
  ;({ profile } = await newProfile())
  await launch()
  const projectId = await newProject(page, 'Film')
  await doInWindow(page, [{ action: 'add_node', input: { id: node, projectId, kind: 'image', name: 'Fox', x: 0, y: 0 } }])
  await cardOf(page, 'Fox').waitFor()
  await fitBoard(page)
}, 90_000)

it('shows a large picture small on the Board, and one that is small or moves as it is', async () => {
  await add('large.png', pictureOf(1600, 800, RED))
  await expect.poll(() => shown('.result', 'large.png')).toEqual([1024, 512, 'red'])
  await add('small.png', pictureOf(800, 400, BLUE))
  await add('moving.png', pictureOf(1200, 600, RED, RED))
  await expect.poll(async () => (await kept()).map(({ size }) => size > 0)).toEqual([false, false, true])
  expect(await shown('.result', 'small.png')).toEqual([800, 400, 'blue'])
  expect(await shown('.result', 'moving.png')).toEqual([1200, 600, 'red'])
  expect(await readdir(join(profile, 'HiggsFlow', 'Film'))).toHaveLength(3)
})

it('shows the file itself in the large view', async () => {
  // Nothing is empty until it is loaded: it opens with what the Board shows.
  const atOnce = await page.locator('.result .open:has(img[alt="large.png"])').evaluate((button) => new Promise((resolve) => {
    (button as HTMLElement).click()
    requestAnimationFrame(() => {
      const image = document.querySelector<HTMLImageElement>('.viewer img[alt="large.png"]')!
      resolve([image.naturalWidth, image.offsetWidth / image.offsetHeight])
    })
  }))
  expect(atOnce).toEqual([1024, 2])
  await expect.poll(() => shown('.viewer', 'large.png')).toEqual([1600, 800, 'red'])
  await page.keyboard.press('Escape')
  await expect.poll(() => page.locator('.viewer').count()).toBe(0)
  // Not before: the browser forgets what it has loaded when it draws one.
  await screenshot(page, 'small pictures 1 board')
})

it('goes on showing what it made when the file changes, and makes it again when it was deleted', async () => {
  const openAgain = async () => {
    await page.locator('.projects .row').filter({ hasText: 'Example' }).click()
    await cardOf(page, 'Anna').waitFor()
    await page.locator('.projects .row').filter({ hasText: 'Film' }).click()
    await cardOf(page, 'Fox').waitFor()
  }
  const file = join(profile, 'HiggsFlow', 'Film', 'Fox.png')
  const [before, { atime, mtime }] = [await readFile(file), await stat(file)]
  // The user is still in the other program.
  await writeFile(file, pictureOf(1600, 800, BLUE))
  await openAgain()
  await expect.poll(() => shown('.result', 'large.png')).toEqual([1024, 512, 'red'])
  await writeFile(file, before)
  await utimes(file, atime, mtime)
  await rm(join(profile, 'previews'), { recursive: true })
  // The browser still has it in its memory. Without that it would hear of it by itself.
  await page.locator('.result img[alt="large.png"]').dispatchEvent('error')
  await expect.poll(async () => (await kept()).map(({ size }) => size > 0)).toEqual([true])
  await expect.poll(() => shown('.result', 'large.png')).toEqual([1024, 512, 'red'])
})

it('takes what it made at the next start, and makes it anew once the file has changed', async () => {
  const [made] = await kept()
  await app.close()
  await launch()
  await expect.poll(() => shown('.result', 'large.png')).toEqual([1024, 512, 'red'])
  await expect.poll(() => shown('.result', 'small.png')).toEqual([800, 400, 'blue'])
  // The two others were made anew with this start. This one was not.
  await expect.poll(kept).toHaveLength(3)
  expect((await kept())[2]).toEqual(made)
  // The file of the first one is called after its Node, without a number.
  await writeFile(join(profile, 'HiggsFlow', 'Film', 'Fox.png'), pictureOf(2048, 512, BLUE))
  await comeBack(page)
  await expect.poll(() => shown('.result', 'large.png')).toEqual([1024, 256, 'blue'])
  expect(errors).toEqual([])
})
