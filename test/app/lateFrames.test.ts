import { copyFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { beforeAll, beforeEach, expect, it, vi } from 'vitest'
import type { Core } from '../../src/core'
import { frameOf, savedFrame } from './clip'
import { boardShown, boardStill, cardOf, newProfile, openApp, screenshot } from './open'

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

const act = <Result = { id: string }>(action: string, input: unknown) => app.evaluate(async (_, [action, input]) => {
  const core = await (globalThis as unknown as { higgsflowCore: Promise<Core> }).higgsflowCore
  const outcome = await core.run({ kind: 'user' }, action, input)
  return outcome.ok ? outcome.result : outcome.reason
}, [action, input] as const) as Promise<Result>

async function addVideo(node: string, file: string, name: string, x: number): Promise<string> {
  const { id } = await act('add_node', { projectId, kind: 'video', name: node, x, y: 0 })
  await copyFile(media(file), join(profile, name))
  return (await act('add_file', { nodeId: id, path: join(profile, name) })).id
}

/** From now on the first frame comes this much after the video says that it is open, and others after it says that it has arrived. */
const comeLate = (first: number, others: number) => page.evaluate((late) => { Object.assign(window, { late }) }, { first, others })
/** From now on no video opens, as if the graphics card had failed. */
const openNone = (fails: boolean) => page.evaluate((fails) => { Object.assign(window, { fails }) }, fails)

async function changePage() {
  await page.evaluate(() => {
    const how = Object.assign(window as unknown as { late: { first: number; others: number }; fails: boolean }, { late: { first: 0, others: 0 }, fails: false })
    const Frame = window.VideoFrame
    /** What a video gives until then. */
    const held = new WeakMap<HTMLVideoElement, { frame: VideoFrame | null; until: number }>()
    const holds = (video: HTMLVideoElement) => performance.now() < (held.get(video)?.until ?? 0)
    window.VideoFrame = new Proxy(Frame, {
      construct(_, given: [HTMLVideoElement]) {
        const [video] = given
        if (!held.has(video)) held.set(video, { frame: null, until: performance.now() + how.late.first })
        if (!holds(video)) return new Frame(...given)
        const { frame } = held.get(video)!
        if (!frame) throw new DOMException('There is no frame yet', 'InvalidStateError')
        return frame.clone()
      },
    })
    const place = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'currentTime')!
    Object.defineProperty(HTMLMediaElement.prototype, 'currentTime', {
      ...place,
      set(this: HTMLVideoElement, time: number) {
        if (how.late.others && this.readyState >= 2) {
          const before = { frame: holds(this) ? held.get(this)!.frame : new Frame(this), until: Infinity }
          held.set(this, before)
          this.addEventListener('seeked', () => { before.until = performance.now() + how.late.others }, { once: true })
          this.addEventListener('emptied', () => before.frame?.close(), { once: true })
        }
        place.set!.call(this, time)
      },
    })
    const { requestVideoFrameCallback } = HTMLVideoElement.prototype
    HTMLVideoElement.prototype.requestVideoFrameCallback = function (told) {
      return requestVideoFrameCallback.call(this, (now, about) => {
        const tell = () => void (holds(this) ? setTimeout(tell, 5) : told(now, about))
        tell()
      })
    }
    const source = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'src')!
    Object.defineProperty(HTMLMediaElement.prototype, 'src', {
      ...source, set(this: HTMLMediaElement, src: string) { source.set!.call(this, how.fails ? 'blob:nothing' : src) },
    })
  })
}

beforeAll(async () => {
  ;({ profile } = await newProfile())
  ;({ app, page } = await openApp(profile, errors))
  await boardShown(page)
  await page.getByTitle('New project').click()
  await page.getByLabel('Project name').fill('Film')
  await page.keyboard.press('Enter')
  await vi.waitFor(async () => {
    const project = await page.evaluate(async () => (await window.higgsflow.snapshot()).rows.projects.at(-1)!)
    expect(project.name).toBe('Film')
    projectId = project.id
  }, { timeout: 10_000 })
  await changePage()
}, 90_000)
beforeEach(() => comeLate(300, 300))

it('shows the still picture of a video whose first frame comes late', async () => {
  rain = await addVideo('Take', 'clip.mp4', 'rain.mp4', 0)
  await card('Take').locator('img[alt="rain.mp4"][src]').waitFor()
  expect(await card('Take').getByText('cannot play').count()).toBe(0)
  await page.locator('.react-flow__pane').click({ position: { x: 5, y: 5 } })
  await page.keyboard.press('f')
  await boardStill(page)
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
  const save = viewer('rain.mp4').getByTitle('Save frame as a picture')
  const says = () => expect.poll(() => save.textContent())
  await page.keyboard.press('End')
  for (const key of [',', ',', '.']) await page.keyboard.press(key)
  await page.keyboard.press('s')
  await says().toBe('Saved to Assets')
  await expect.poll(() => frameOf(page, '.viewer video')).toBe(148)
  for (const key of ['Home', '.']) await page.keyboard.press(key)
  await says().toMatch(/^Save frame/)
  await page.keyboard.press('s')
  await says().toBe('Saved to Assets')
  const moments = () => page.evaluate(async () => (await window.higgsflow.snapshot()).rows.results.flatMap(({ cameFrom }) => cameFrom?.moment ?? []))
  expect((await moments()).slice(-2)).toEqual([5.92, 0.04])
  await page.keyboard.press('Escape')
  expect(errors).toEqual([])
})

it('saves nothing when the frame does not come', async () => {
  const results = () => page.evaluate(async () => (await window.higgsflow.snapshot()).rows.results.length)
  const before = await results()
  await comeLate(0, 60_000)
  expect(await act('save_frame', { resultId: rain })).toBe('This frame of "rain.mp4" could not be read. Try again, or take another one.')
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
  await page.waitForTimeout(2000)
  await snow.getByTitle('View large').click()
  await expect.poll(() => frameOf(page, '.viewer video')).toBe(0)
  await page.keyboard.press('Escape')
  await snow.locator('img[alt="snow.mp4"][src]').waitFor()
})

it('logged no other errors', () => expect(errors).toEqual([]))
