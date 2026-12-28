import { copyFile, mkdir, readdir, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { ElectronApplication, Locator, Page } from 'playwright'
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest'
import type { Core } from '../../src/core'
import type { AskedAction } from '../../src/core/actions'
import type { HiggsflowApi } from '../../src/preload'
import { boardShown, cardOf, newProfile, openApp, screenshot } from './open'

/**
 * Adds and plays small real videos like a user. The steps share one window and depend on each other. `clip.mp4` has 150
 * frames in six seconds and a tone, and each frame shows its number: the eight fields at the top are its bits, white for 1.
 */
let app: ElectronApplication
let page: Page
let profile: string
const errors: string[] = []

// Several real videos are played in a step, and the computer may be busy.
vi.setConfig({ testTimeout: 40_000 })
const media = (name: string) => join(import.meta.dirname, '..', 'media', name)
const card = (name: string) => cardOf(page, name)
const shot = (name: string) => screenshot(page, `video ${name}`)

/** Gives a file to the button with this title on a Node, the way the dialog of the Mac would. */
const choose = (node: string, path: string) => card(node).locator('input[type="file"]').last().setInputFiles(path)
/** The files the app made for the pictures of Results, each with when it was written. */
async function stills(): Promise<Record<string, number>> {
  const folder = join(profile, 'previews')
  const names = await readdir(folder).catch(() => [])
  return Object.fromEntries(await Promise.all(names.map(async (name) => [name, (await stat(join(folder, name))).mtimeMs] as const)))
}
/** Which frame of `clip.mp4` a picture or video on the page shows. */
const frameOf = (selector: string) => page.locator(selector).evaluate((element) => {
  const shown = element as HTMLVideoElement & HTMLImageElement
  const canvas = new OffscreenCanvas(160, 90)
  const context = canvas.getContext('2d')!
  context.drawImage(shown, 0, 0, 160, 90)
  return Array.from({ length: 8 }, (_, bit) => (context.getImageData(bit * 20 + 10, 20, 1, 1).data[0]! > 128 ? 2 ** bit : 0)).reduce((sum, value) => sum + value, 0)
})

/** What a saved picture of a frame of `clip.mp4` is: its size, which frame, and whether the lower half has exactly the colour the video was made with. */
async function pictureIn(path: string) {
  const { size, frame, below } = await page.evaluate(async (base64) => {
    const bytes = Uint8Array.from(atob(base64), (letter) => letter.charCodeAt(0))
    const image = await createImageBitmap(new Blob([bytes], { type: 'image/png' }))
    const context = new OffscreenCanvas(image.width, image.height).getContext('2d')!
    context.drawImage(image, 0, 0)
    const at = (x: number, y: number) => [...context.getImageData(x, y, 1, 1).data]
    const frame = Array.from({ length: 8 }, (_, bit) => (at(bit * 20 + 10, 20)[0]! > 128 ? 2 ** bit : 0)).reduce((sum, value) => sum + value, 0)
    return { size: [image.width, image.height], frame, below: at(80, 70) }
  }, (await readFile(path)).toString('base64'))
  const isNear = (colour: number[]) => below.every((value, index) => Math.abs(value - colour[index]!) <= 2)
  return { size, frame, colour: isNear([255, 0, 0, 255]) ? 'red' : isNear([0, 0, 255, 255]) ? 'blue' : below }
}

const sizeOf = async (element: Locator) => { const box = (await element.boundingBox())!; return [box.width, box.height].map(Math.round) }

/** Does Actions as the user, for what these steps do not test. */
async function run(ask: (projectId: string, nodeId: (name: string) => string) => AskedAction[]) {
  const [projectId, nodes] = await page.evaluate(async () => {
    const { rows } = await (window as unknown as { higgsflow: HiggsflowApi }).higgsflow.snapshot()
    return [rows.projects.at(-1)!.id, rows.nodes.map(({ id, name }) => [name, id] as const)]
  })
  const outcome = await page.evaluate((asked) => (window as unknown as { higgsflow: HiggsflowApi }).higgsflow.run(asked), ask(projectId, (name) => new Map(nodes).get(name)!))
  if (!outcome.ok) throw new Error(outcome.reason)
}
/** Shows the whole Board, with no Node selected. */
async function fit() {
  await page.locator('.react-flow__pane').click({ position: { x: 5, y: 5 } })
  await page.keyboard.press('f')
  await page.waitForTimeout(300)
}

async function launch() {
  ;({ app, page } = await openApp(profile, errors))
  await boardShown(page)
}

beforeAll(async () => {
  ;({ profile } = await newProfile())
  // Left from Projects that are gone.
  await mkdir(join(profile, 'previews'))
  await writeFile(join(profile, 'previews', 'old'), '')
  await utimes(join(profile, 'previews', 'old'), new Date(), new Date(Date.now() - 31 * 24 * 60 * 60 * 1000))
  await launch()
  await page.getByTitle('New project').click()
  await page.getByLabel('Project name').fill('Film')
  await run((projectId) => [
    { action: 'add_node', input: { projectId, kind: 'video', name: 'Take', x: 0, y: 0 } },
    { action: 'add_node', input: { projectId, kind: 'video', name: 'Other', x: 340, y: 0 } },
  ])
  await card('Other').waitFor()
  for (const name of ['Take', 'Other']) await run((_, nodeId) => [{ action: 'choose_model', input: { id: nodeId(name), modelId: 'seedance_2_0' } }])
  await fit()
}, 90_000)

afterEach(async ({ task }) => {
  if (task.result?.state === 'fail') await shot(`failed: ${task.name}`)
})

afterAll(async () => {
  await app?.close()
  if (profile) await rm(profile, { recursive: true, force: true })
}, 30_000)

it('adds a video of the user, and shows a still picture of it that is made once and not kept in the Project', async () => {
  const original = join(profile, 'rain.mp4')
  await copyFile(media('clip.mp4'), original)
  await choose('Take', original)
  await expect.poll(() => card('Take').locator('img[alt="rain.mp4"]').evaluate((image) => (image as HTMLImageElement).naturalWidth)).toBe(160)
  expect(await frameOf('img[alt="rain.mp4"]')).toBe(0)
  expect(await page.locator('video').count()).toBe(0)
  const folder = join(profile, 'HiggsFlow', 'Film')
  expect(await readdir(folder)).toEqual(['Take.mp4'])
  expect(await readFile(join(folder, 'Take.mp4'))).toEqual(await readFile(media('clip.mp4')))
  await expect.poll(async () => Object.keys(await stills())).toHaveLength(1)
  await shot('1 still')

  const made = await stills()
  const shownAgain = () => card('Take').locator('img[alt="rain.mp4"][src]').waitFor()
  await page.reload()
  await shownAgain()
  expect(await stills()).toEqual(made)
  // It can be made again at any time.
  await rm(join(profile, 'previews'), { recursive: true })
  await page.reload()
  await shownAgain()
  await expect.poll(async () => Object.keys(await stills())).toEqual(Object.keys(made))
})

it('says that this Mac cannot play a video, and shows it in Finder', async () => {
  await choose('Other', media('unplayable.mov'))
  const result = card('Other').locator('.result')
  await result.getByText('This Mac cannot play this video').waitFor()
  await shot('2 unplayable')
  await result.getByRole('button', { name: 'Show in Finder' }).first().click()
  const shown = () => app.evaluate(() => (globalThis as { shownInFinder?: string[] }).shownInFinder ?? [])
  await expect.poll(shown).toEqual([expect.stringMatching(/\/HiggsFlow\/Film\/Other\.mov$/)])
  expect(Object.keys(await stills())).toHaveLength(1)
})

it('refuses a damaged video on the Node, also one that begins well', async () => {
  const whole = await readFile(media('clip.mp4'))
  // The list of what is in the file comes last in this one. With it in front, a file that is cut short still opens.
  const list = whole.indexOf('moov') - 4
  const [begin, frames, end] = [whole.subarray(0, whole.indexOf('mdat') - 4), whole.subarray(whole.indexOf('mdat') - 4, list), Buffer.from(whole.subarray(list))]
  for (let at = end.indexOf('stco'); at >= 0; at = end.indexOf('stco', at + 4)) {
    const count = end.readUInt32BE(at + 8)
    for (let each = 0; each < count; each++) end.writeUInt32BE(end.readUInt32BE(at + 12 + each * 4) + end.length, at + 12 + each * 4)
  }
  const listFirst = Buffer.concat([begin, end, frames])
  for (const [name, content] of [['Half.mp4', whole.subarray(0, whole.length / 2)], ['Short.mp4', listFirst.subarray(0, listFirst.length - 4000)]] as const) {
    const path = join(profile, name)
    await writeFile(path, content)
    await choose('Other', path)
    await expect.poll(() => card('Other').getByRole('alert').textContent()).toBe(`“${name}” is damaged or not a video, so it was not added.`)
  }
  expect(await card('Other').locator('.result').count()).toBe(1)
  await writeFile(join(profile, 'Whole.mp4'), listFirst)
  await choose('Other', join(profile, 'Whole.mp4'))
  await card('Other').locator('img[alt="Whole.mp4"]').waitFor()
  expect(await card('Other').getByRole('alert').count()).toBe(0)
})

it('puts a video straight into a Port that takes videos', async () => {
  const port = card('Other').locator('[data-port="video_references"]')
  await port.getByTitle('Choose for video references').click()
  await port.getByRole('button', { name: 'Add a video from this Mac…' }).waitFor()
  await port.locator('input[type="file"]').setInputFiles(media('clip.mp4'))
  await port.getByTitle('Remove clip.mp4 from video references').locator('img').waitFor()
  await shot('3 in a port')
  // While a file is dragged, only its type is known.
  const takes = (node: string, type: string) => card(node).evaluate((element, type) => {
    const dataTransfer = new DataTransfer()
    dataTransfer.items.add(new File([], 'dragged', { type }))
    return !element.querySelector('.node')!.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer }))
  }, type)
  expect(await Promise.all([takes('Other', 'video/mp4'), takes('Other', 'image/png')])).toEqual([true, true])
  await run((_, nodeId) => [{ action: 'choose_model', input: { id: nodeId('Other'), modelId: 'kling3_0' } }])
  await expect.poll(() => takes('Other', 'video/mp4')).toBe(false)
})

it('plays a video on its Node, and only one at a time', async () => {
  await fit()
  const rain = card('Take').locator('.result').first()
  const whole = card('Other').locator('.result').filter({ has: page.locator('[alt="Whole.mp4"]') })
  const size = await sizeOf(rain)
  await rain.getByTitle('Play').click()
  await expect.poll(() => page.locator('video').evaluateAll((all) => all.map((video) => (video as HTMLVideoElement).paused))).toEqual([false])
  await expect.poll(() => frameOf('video')).toBeGreaterThan(3)
  await shot('4 playing')
  await rain.getByTitle('Pause').click()
  const stopped = await frameOf('video')
  await page.waitForTimeout(150)
  expect(await frameOf('video')).toBe(stopped)
  expect(await sizeOf(rain)).toEqual(size)

  await rain.getByTitle('Play').click()
  await whole.getByTitle('Play').click()
  await whole.locator('video').waitFor()
  await rain.locator('video').waitFor({ state: 'detached' })
  await rain.locator('img[alt="rain.mp4"]').waitFor()
  await expect.poll(() => page.locator('video').evaluateAll((all) => all.map((video) => (video as HTMLVideoElement).paused))).toEqual([false])
})

it('plays a video in the large view with the usual keys, frame by frame, and starts nothing on the Board', async () => {
  const before = await page.locator('.react-flow__node').count()
  await card('Take').locator('.result').first().getByTitle('View large').click()
  const viewer = page.getByRole('dialog', { name: 'rain.mp4' })
  await viewer.locator('video').waitFor()
  // The Board shows still pictures again.
  await expect.poll(() => page.locator('video').count()).toBe(1)
  const frame = () => frameOf('.viewer video')
  const state = () => viewer.locator('video').evaluate((element) => { const { paused, loop, muted } = element as HTMLVideoElement; return { paused, loop, muted } })
  expect(await state()).toEqual({ paused: true, loop: false, muted: false })
  await expect.poll(frame).toBe(0)
  await shot('5 large')

  for (const [key, expected] of [['.', 1], ['.', 2], ['.', 3], [',', 2], ['End', 149], ['.', 149], [',', 148], [',', 147], ['.', 148], ['Home', 0], [',', 0], ['ArrowRight', 25], ['.', 26], ['ArrowLeft', 1]] as const) {
    await page.keyboard.press(key)
    await expect.poll(frame, { message: `after ${key}` }).toBe(expected)
  }
  // The same place of the keys on another layout, and presses faster than frames arrive.
  await page.keyboard.press('Home')
  await page.evaluate(() => { for (let press = 0; press < 10; press++) document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ю', code: 'Period', bubbles: true, cancelable: true })) })
  await expect.poll(frame).toBe(10)

  await page.keyboard.press('Space')
  await expect.poll(async () => (await state()).paused).toBe(false)
  await expect.poll(frame).toBeGreaterThan(12)
  await page.keyboard.press('.') // stops at the next frame
  await expect.poll(async () => (await state()).paused).toBe(true)
  // It stays on its last frame, and begins again when it is played once more.
  await viewer.getByLabel('Position').fill('5.02')
  await expect.poll(frame).toBe(125)
  await page.keyboard.press('Space')
  await expect.poll(async () => (await state()).paused).toBe(false)
  await expect.poll(async () => (await state()).paused).toBe(true)
  expect(await frame()).toBe(149)
  await page.keyboard.press('l')
  await page.keyboard.press('m')
  await expect.poll(state).toEqual({ paused: true, loop: true, muted: true })
  await page.keyboard.press('Space')
  await expect.poll(frame).toBeLessThan(100)
  expect((await state()).paused).toBe(false)
  await page.keyboard.press('Space')

  await viewer.getByLabel('Position').fill('1.21')
  await expect.poll(frame).toBe(30)
  await viewer.getByTitle(/^Next frame/).click()
  await expect.poll(frame).toBe(31)
  await viewer.getByTitle(/^Loop/).click()
  await viewer.getByTitle(/^Sound/).click()
  await viewer.getByTitle(/^Play/).click()
  await expect.poll(state).toEqual({ paused: false, loop: false, muted: false })
  // A click does not leave the keys to the button.
  await page.keyboard.press('Space')
  await expect.poll(state).toEqual({ paused: true, loop: false, muted: false })
  for (const key of ['t', 'v', 'Backspace', 'ControlOrMeta+d', 'ControlOrMeta+Enter', 'g', 'a']) await page.keyboard.press(key)
  await page.keyboard.press('Escape')
  await viewer.waitFor({ state: 'detached' })
  expect(await page.locator('.react-flow__node').count()).toBe(before)
  expect(await page.locator('.waiting, .panel').count()).toBe(0)
  expect(await page.locator('video').count()).toBe(0)
})

it('goes on where the Node was, and from variant to variant', async () => {
  for (const name of ['snow.mp4', 'wind.mp4']) {
    await copyFile(media('clip.mp4'), join(profile, name))
    await choose('Take', join(profile, name))
    await card('Take').locator(`img[alt="${name}"][src]`).waitFor()
  }
  await fit()
  const snow = card('Take').locator('.result').filter({ has: page.locator('[alt="snow.mp4"]') })
  await snow.getByTitle('Play').click()
  await expect.poll(() => frameOf('video')).toBeGreaterThan(8)
  const large = page.locator('.viewer video')
  const isPaused = () => large.evaluate((video) => (video as HTMLVideoElement).paused)
  await card('Take').locator('.result:has(video)').getByTitle('View large').click()
  const viewer = (name: string) => page.getByRole('dialog', { name })
  await viewer('snow.mp4').getByText('2 of 3').waitFor()
  expect(await isPaused()).toBe(false)
  await page.keyboard.press('Space')
  await expect.poll(() => frameOf('.viewer video')).toBeGreaterThan(8)
  // The next one starts from its beginning, and does not play, because this one did not.
  await page.keyboard.press('ArrowUp')
  await viewer('wind.mp4').getByText('1 of 3').waitFor()
  await expect.poll(() => large.evaluate((video) => (video as HTMLVideoElement).readyState)).toBe(4)
  expect([await frameOf('.viewer video'), await isPaused()]).toEqual([0, true])
  await page.keyboard.press('ArrowUp') // there is none before it
  await page.keyboard.press('Space')
  await viewer('wind.mp4').getByTitle(/^Next variant/).click()
  await viewer('snow.mp4').waitFor()
  await expect.poll(isPaused).toBe(false)
  await page.keyboard.press('ArrowDown')
  await viewer('rain.mp4').getByText('3 of 3').waitFor()
  await shot('6 variants')
  await viewer('rain.mp4').getByRole('button', { name: 'Close' }).click()

  // One that cannot be played is a variant like the others.
  await card('Other').locator('.result').filter({ hasText: 'This Mac cannot play this video' }).getByTitle('View large').click()
  await viewer('unplayable.mov').getByText('This Mac cannot play this video').waitFor()
  await viewer('unplayable.mov').getByText('It gives no frames either.').waitFor()
  expect(await viewer('unplayable.mov').getByLabel('Position').count()).toBe(0)
  expect(await viewer('unplayable.mov').getByRole('button', { name: 'Show in Finder' }).count()).toBe(1)
  await shot('7 unplayable large')
  await page.keyboard.press('Escape')
})

it('saves the frame that is shown, and the last one, as pictures with the size and colours of the video', async () => {
  const folder = join(profile, 'HiggsFlow', 'Film')
  const picture = (name: string) => pictureIn(join(folder, name))
  await fit()
  await card('Take').locator('.result').filter({ has: page.locator('[alt="rain.mp4"]') }).getByTitle('View large').click()
  const viewer = page.getByRole('dialog', { name: 'rain.mp4' })
  await expect.poll(() => frameOf('.viewer video')).toBe(0)
  await shot('8 saving frames')
  const save = viewer.getByTitle('Save frame as a picture')
  const saveLast = viewer.getByTitle('Save last frame as a picture')
  const saved = (button: Locator) => expect.poll(() => button.textContent()).toBe('Saved to Assets')

  // The frame that was asked for before it arrived.
  for (let press = 0; press < 3; press++) await page.keyboard.press('.')
  await page.keyboard.press('s')
  await saved(save)
  expect(await picture('rain frame.png')).toEqual({ size: [160, 90], frame: 3, colour: 'red' })
  await shot('9 frame saved')
  await page.keyboard.press('.')
  await expect.poll(() => save.textContent()).toMatch(/^Save frame/)
  await page.keyboard.press(',')
  await saved(save)
  await page.keyboard.press('s') // it is there already

  // While it plays, it stops at what is saved.
  await page.keyboard.press('Space')
  await expect.poll(() => frameOf('.viewer video')).toBeGreaterThan(80)
  await page.keyboard.press('s')
  await saved(save)
  const stopped = await frameOf('.viewer video')
  expect(await picture('rain frame 2.png')).toEqual({ size: [160, 90], frame: stopped, colour: 'blue' })

  await page.keyboard.press('Home')
  await expect.poll(() => frameOf('.viewer video')).toBe(0)
  await page.keyboard.press('Shift+S')
  await saved(saveLast)
  expect(await picture('rain frame 3.png')).toEqual({ size: [160, 90], frame: 149, colour: 'blue' })
  expect(await frameOf('.viewer video')).toBe(0)
  await save.click()
  await saved(save)
  expect(await picture('rain frame 4.png')).toEqual({ size: [160, 90], frame: 0, colour: 'red' })
  await viewer.getByRole('button', { name: 'Close' }).click()

  const assets = async () => Number(await page.getByRole('button', { name: /^Assets/ }).locator('.count').textContent())
  const before = await assets()
  await page.keyboard.press('ControlOrMeta+z')
  await expect.poll(assets).toBe(before - 1)
})

it('puts a saved frame straight into a Port and on the Board, and tells where it is from', async () => {
  await run((projectId) => [{ action: 'add_node', input: { projectId, kind: 'video', name: 'Next', x: 680, y: 0 } }])
  await run((_, nodeId) => [{ action: 'choose_model', input: { id: nodeId('Next'), modelId: 'kling3_0' } }])
  await fit()
  await card('Next').getByTitle('Choose for first frame').click()
  // The oldest is the first that was saved.
  await card('Next').getByRole('dialog').getByTitle('rain frame').first().click()
  await card('Next').getByTitle('Remove rain frame from first frame').locator('img').waitFor()
  expect(await frameOf('[title="Remove rain frame from first frame"] img')).toBe(3)
  await shot('10 frame in a port')

  const nodes = await page.locator('.react-flow__node').count()
  await page.getByRole('button', { name: /^Assets/ }).click()
  await page.getByRole('complementary', { name: 'Assets' }).locator('.result:has([alt="rain frame"])').first().getByTitle('Add to the board').click()
  await expect.poll(() => page.locator('.react-flow__node').count()).toBe(nodes + 1)
  await page.getByRole('complementary', { name: 'Assets' }).getByTitle('Close').click()
  await page.locator('.react-flow__node.selected .result').getByTitle('View large').click()
  await page.getByRole('dialog', { name: 'rain frame' }).getByText('rain.mp4, at 0:05.96').waitFor()
  await shot('11 where it is from')
  await page.keyboard.press('Escape')
})

it('gives an Agent a frame also while nobody sees the window, and says when a video gives none', async () => {
  const save = (name: string, moment?: number) => app.evaluate(async (_, [name, moment]) => {
    const core = await (globalThis as unknown as { higgsflowCore: Promise<Core> }).higgsflowCore
    const { id } = (await core.snapshot()).rows.results.find((result) => result.name === name)!
    const outcome = await core.run({ kind: 'agent', name: 'Claude Code' }, 'save_frame', { resultId: id, moment })
    return outcome.ok ? outcome.result : outcome.reason
  }, [name, moment] as const)
  const sleeps = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.webContents.getBackgroundThrottling())
  // As when it is covered or minimised. No video opens in it then.
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.webContents.setBackgroundThrottling(true))
  await expect.poll(() => page.evaluate(() => document.hidden)).toBe(true)
  expect(await Promise.all([save('snow.mp4', 1.21), save('snow.mp4')])).toMatchObject([{ moment: 1.2 }, { moment: 5.96 }])
  expect(await sleeps()).toBe(true)
  expect(await save('unplayable.mov')).toBe('This Mac cannot play "unplayable.mov", so it gives no frames.')
  expect(await sleeps()).toBe(true)
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.webContents.setBackgroundThrottling(false))
  const folder = join(profile, 'HiggsFlow', 'Film')
  const frames = await Promise.all(['snow frame.png', 'snow frame 2.png'].map((name) => pictureIn(join(folder, name))))
  expect(frames.map(({ frame }) => frame).toSorted((one, other) => one - other)).toEqual([30, 149])
})

it('lists the keys for playing', async () => {
  await fit()
  await page.keyboard.press('Shift+Slash')
  const dialog = page.getByRole('dialog', { name: 'Keyboard shortcuts' })
  await dialog.getByText('Play or pause').waitFor()
  await shot('12 shortcuts')
  await page.keyboard.press('Escape')
})

it('logged no errors', () => expect(errors).toEqual([]))
