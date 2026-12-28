import { copyFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { beforeAll, beforeEach, expect, it } from 'vitest'
import { frameOf, savedFrame } from './clip'
import { letVideosBeLate } from './late'
import { boardShown, cardOf, newProfile, openApp, screenshot } from './open'
import { doInCore, fitBoard, newProject } from './steps'

/**
 * Videos on a computer that has too much to do. A video then says that it is open, or has arrived somewhere, before its frame is there,
 * and still gives the one from before. On GitHub's Linux machines that was one jump in four. Here the page is made to do so each time.
 */
let app: ElectronApplication
let page: Page
let profile: string
let projectId: string
let rain: string
const errors: string[] = []

const media = (name: string) => join(import.meta.dirname, '..', 'media', name)
const card = (name: string) => cardOf(page, name)
const viewer = (name: string) => page.getByRole('dialog', { name })

const act = <Result = { id: string }>(action: string, input: unknown) => doInCore<Result>(app, action, input)

async function addVideo(node: string, file: string, name: string, x: number): Promise<string> {
  const { id } = await act('add_node', { projectId, kind: 'video', name: node, x, y: 0 })
  await copyFile(media(file), join(profile, name))
  return (await act('add_file', { nodeId: id, path: join(profile, name) })).id
}

/** From now on the first frame comes this much after the video says that it is open, and others after it says that it has arrived. */
const comeLate = (first: number, others: number) => page.evaluate((late) => { Object.assign(window, { late }) }, { first, others })
/** From now on no video opens, as if the graphics card had failed. */
const openNone = (fails: boolean) => page.evaluate((fails) => { Object.assign(window, { fails }) }, fails)

beforeAll(async () => {
  ;({ profile } = await newProfile())
  ;({ app, page } = await openApp(profile, errors))
  await boardShown(page)
  projectId = await newProject(page, 'Film')
  await page.evaluate(letVideosBeLate)
}, 90_000)
beforeEach(() => comeLate(300, 300))

it('shows the still picture of a video whose first frame comes late', async () => {
  rain = await addVideo('Take', 'clip.mp4', 'rain.mp4', 0)
  await card('Take').locator('img[alt="rain.mp4"][src]').waitFor()
  expect(await card('Take').getByText('cannot play').count()).toBe(0)
  await fitBoard(page)
})

it('saves the frame that was asked for, never the one from before', async () => {
  const saved = async (moment?: number) => {
    const { moment: at } = await act<{ moment: number }>('save_frame', { resultId: rain, moment })
    return at
  }
  expect(await saved()).toBe(5.96)
  expect(await savedFrame(page, join(profile, 'HiggsFlow', 'Film', 'rain frame.png'))).toEqual({ size: [160, 90], frame: 149, colour: 'blue' })
  // Also when it is asked for one in the frame that is there already, and for several at once.
  expect(await Promise.all([saved(0), saved(0.09), saved(3), saved(5.9)])).toEqual([0, 0.08, 3, 5.88])
})

it('goes frame by frame and saves what is on the screen', async () => {
  await card('Take').getByTitle('View large').click()
  const button = (title: string) => viewer('rain.mp4').getByTitle(title)
  const moments = () => page.evaluate(async () => (await window.higgsflow.snapshot()).rows.results.flatMap(({ cameFrom }) => cameFrom?.moment ?? []))
  /** Saves the frame after all these keys. The button also says "Saved" of a frame on the way that was saved before, so it proves nothing alone. */
  const save = async (...keys: string[]) => {
    const before = (await moments()).length
    for (const key of [...keys, 's']) await page.keyboard.press(key)
    await expect.poll(async () => (await moments()).length).toBe(before + 1)
    // Until it is done, pressing S again does nothing.
    await expect.poll(() => button('Save last frame as a picture').isEnabled()).toBe(true)
    await expect.poll(() => button('Save frame as a picture').textContent()).toBe('Saved to Assets')
    return (await moments()).at(-1)
  }
  expect(await save('End', ',', ',', '.')).toBe(5.92)
  expect(await frameOf(page, '.viewer video')).toBe(148)
  expect(await save('Home', '.')).toBe(0.04)
  expect(await frameOf(page, '.viewer video')).toBe(1)
  await page.keyboard.press('Escape')
  expect(errors).toEqual([])
})

it('saves nothing when the frame does not come', async () => {
  const results = () => page.evaluate(async () => (await window.higgsflow.snapshot()).rows.results.length)
  const before = await results()
  await comeLate(0, 60_000)
  await expect(act('save_frame', { resultId: rain })).rejects.toThrow(/^This frame of "rain\.mp4" could not be read\. Try again, or take another one\.$/)
  expect(await results()).toBe(before)
  expect(errors.splice(0)).toEqual([expect.stringMatching(/^A frame of a video could not be read/)])
})

it('looks again at a video that did not open for a reason that is not its own', async () => {
  await comeLate(0, 0)
  await openNone(true)
  await addVideo('Other', 'clip.mp4', 'snow.mp4', 340)
  const snow = card('Other').locator('.result')
  await snow.getByText('This Mac cannot play this video').waitFor()
  await screenshot(page, 'late frames 1 did not open')
  expect(errors.splice(0)).toContainEqual(expect.stringMatching(/^A video or sound could not be shown/))
  await openNone(false)
  // The app looks again after as long. In the page, so that this ends after what began before it, however busy the computer is.
  await page.evaluate(() => new Promise((resolve) => { setTimeout(resolve, 2000) }))
  await snow.getByTitle('View large').click()
  await expect.poll(() => frameOf(page, '.viewer video')).toBe(0)
  await page.keyboard.press('Escape')
  await snow.locator('img[alt="snow.mp4"][src]').waitFor()
})

it('logged no other errors', () => expect(errors).toEqual([]))
