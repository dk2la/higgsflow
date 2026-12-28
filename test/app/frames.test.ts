import { copyFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { ElectronApplication, Locator, Page } from 'playwright'
import { beforeAll, expect, it, vi } from 'vitest'
import type { Core } from '../../src/core'
import type { Actor } from '../../src/shared/changes'
import { frameOf, savedFrame } from './clip'
import { boardShown, boardStill, cardOf, newProfile, openApp, screenshot } from './open'

/** Saves frames of small real videos like a user and like an Agent. The steps share one window and depend on each other. */
let app: ElectronApplication
let page: Page
let profile: string
let projectId: string
const errors: string[] = []

const media = (name: string) => join(import.meta.dirname, '..', 'media', name)
const card = (name: string) => cardOf(page, name)
const shot = (name: string) => screenshot(page, `frames ${name}`)
const shown = () => frameOf(page, '.viewer video')
const saved = (name: string) => savedFrame(page, join(profile, 'HiggsFlow', 'Film', name))

const USER: Actor = { kind: 'user' }
/** Does an Action in the core, past the window. Gives its result, or the sentence with which it was refused. */
const act = <Result = { id: string }>(action: string, input: unknown, actor: Actor = USER) => app.evaluate(async (_, [actor, action, input]) => {
  const core = await (globalThis as unknown as { higgsflowCore: Promise<Core> }).higgsflowCore
  const outcome = await core.run(actor, action, input)
  return outcome.ok ? outcome.result : outcome.reason
}, [actor, action, input] as const) as Promise<Result>

/** Shows the whole Board, with no Node selected. */
async function fit() {
  await page.locator('.react-flow__pane').click({ position: { x: 5, y: 5 } })
  await page.keyboard.press('f')
  await boardStill(page)
}
async function addVideo(node: string, file: string, name: string, x: number): Promise<string> {
  const { id } = await act('add_node', { projectId, kind: 'video', name: node, x, y: 0 })
  await copyFile(media(file), join(profile, name))
  return (await act('add_file', { nodeId: id, path: join(profile, name) })).id
}

let rain: string
let strange: string
beforeAll(async () => {
  ;({ profile } = await newProfile())
  ;({ app, page } = await openApp(profile, errors))
  await boardShown(page)
  await page.getByTitle('New project').click()
  await page.getByLabel('Project name').fill('Film')
  await page.keyboard.press('Enter')
  // `act` goes past the window, so the name has to be saved first: the folder of the files is named after it.
  await vi.waitFor(async () => {
    const project = await page.evaluate(async () => (await window.higgsflow.snapshot()).rows.projects.at(-1)!)
    expect(project.name).toBe('Film')
    projectId = project.id
  }, { timeout: 10_000 })
  rain = await addVideo('Take', 'clip.mp4', 'rain.mp4', 0)
  strange = await addVideo('Strange', 'unplayable.mov', 'strange.mov', 340)
  await card('Take').locator('img[alt="rain.mp4"][src]').waitFor()
  await fit()
}, 90_000)

it('saves the frame that is shown, and the last one, as pictures with the size and colours of the video', async () => {
  await card('Take').getByTitle('View large').click()
  const viewer = page.getByRole('dialog', { name: 'rain.mp4' })
  await expect.poll(shown).toBe(0)
  await shot('1 large view')
  const save = viewer.getByTitle('Save frame as a picture')
  const saveLast = viewer.getByTitle('Save last frame as a picture')
  const says = (button: Locator) => expect.poll(() => button.textContent())

  // Also when the frame that was asked for is still on its way.
  for (let press = 0; press < 3; press++) await page.keyboard.press('.')
  await page.keyboard.press('s')
  await says(save).toBe('Saved to Assets')
  expect(await saved('rain frame.png')).toEqual({ size: [160, 90], frame: 3, colour: 'red' })
  await shot('2 saved')
  await page.keyboard.press('.')
  await says(save).toMatch(/^Save frame/)
  await page.keyboard.press(',')
  await says(save).toBe('Saved to Assets')
  await page.keyboard.press('s') // it is there already

  // While it plays, it stops at what is saved.
  await viewer.getByLabel('Position').fill('3.02')
  await expect.poll(shown).toBe(75)
  await page.keyboard.press('Space')
  await expect.poll(shown).toBeGreaterThan(80)
  await page.keyboard.press('s')
  await says(save).toBe('Saved to Assets')
  expect(await saved('rain frame 2.png')).toEqual({ size: [160, 90], frame: await shown(), colour: 'blue' })

  await page.keyboard.press('Home')
  await expect.poll(shown).toBe(0)
  await page.keyboard.press('Shift+S')
  await says(saveLast).toBe('Saved to Assets')
  expect(await saved('rain frame 3.png')).toEqual({ size: [160, 90], frame: 149, colour: 'blue' })
  expect(await shown()).toBe(0)
  await save.click()
  await says(save).toBe('Saved to Assets')
  expect(await saved('rain frame 4.png')).toEqual({ size: [160, 90], frame: 0, colour: 'red' })
  await page.keyboard.press('Escape')

  const assets = () => page.getByRole('button', { name: /^Assets/ }).locator('.count').textContent()
  expect(await assets()).toBe('6')
  await page.keyboard.press('ControlOrMeta+z')
  await expect.poll(assets).toBe('5')
})

it('says of a video that the app cannot play that it gives no frames', async () => {
  await card('Strange').getByTitle('View large').click()
  const viewer = page.getByRole('dialog', { name: 'strange.mov' })
  await viewer.getByText('This Mac cannot play this video, so it gives no frames').waitFor()
  expect(await viewer.getByTitle(/^Save/).count()).toBe(0)
  await shot('3 no frames')
  await page.keyboard.press('Escape')
})

it('puts a saved frame straight into a Port and on the Board, and tells where it is from', async () => {
  const { id } = await act('add_node', { projectId, kind: 'video', name: 'Next', x: 680, y: 0 })
  await act('choose_model', { id, modelId: 'kling3_0' })
  await fit()
  await card('Next').getByTitle('Choose for first frame').click()
  const chosen = card('Next').getByRole('dialog').getByTitle('rain frame').first() // the newest
  await chosen.waitFor()
  await shot('4 choosing')
  await chosen.click()
  await card('Next').getByTitle('Remove rain frame from first frame').locator('img').waitFor()
  await expect.poll(() => frameOf(page, '[title="Remove rain frame from first frame"] img')).toBe(149)
  await shot('5 in a port')

  const nodes = await page.locator('.react-flow__node').count()
  await page.getByRole('button', { name: /^Assets/ }).click()
  const panel = page.getByRole('complementary', { name: 'Assets' })
  await panel.locator('.result:has([alt="rain frame"])').first().getByTitle('Add to the board').click()
  await expect.poll(() => page.locator('.react-flow__node').count()).toBe(nodes + 1)
  await panel.getByTitle('Close').click()
  await page.locator('.react-flow__node.selected .result').getByTitle('View large').click()
  await page.getByRole('dialog', { name: 'rain frame' }).getByText('rain.mp4, at 0:05.96').waitFor()
  await shot('6 where it is from')
  await page.keyboard.press('Escape')
})

it('stays on the frame that is saved, also in a video that jumped while it plays', async () => {
  await card('Take').getByTitle('View large').click()
  const viewer = page.getByRole('dialog', { name: 'rain.mp4' })
  await expect.poll(shown).toBe(0)
  await page.keyboard.press('Space')
  await viewer.getByLabel('Position').fill('3.02')
  await expect.poll(shown).toBeGreaterThan(80)
  await page.keyboard.press('s')
  await expect.poll(() => viewer.getByTitle('Save frame as a picture').textContent()).toBe('Saved to Assets')
  // One more frame can come after a video was stopped, unless it was told to go back to this one.
  expect(await viewer.locator('video').evaluate((video) => (video as HTMLVideoElement).currentTime)).toBeCloseTo((await shown()) / 25 + 0.001, 5)
  await page.keyboard.press('Escape')
})

it('gives an Agent frames, and keeps the window awake for that as long as it takes', async () => {
  const agent: Actor = { kind: 'agent', name: 'Claude Code' }
  // A covered or minimised window sleeps and opens no video. Under Playwright a page is never hidden, so this only sees that it is woken.
  await app.evaluate(({ BrowserWindow }) => {
    const { webContents } = BrowserWindow.getAllWindows()[0]!
    webContents.setBackgroundThrottling(true)
    const sleeps: boolean[] = []
    const set = webContents.setBackgroundThrottling.bind(webContents)
    webContents.setBackgroundThrottling = (allowed) => { sleeps.push(allowed); set(allowed) }
    Object.assign(globalThis, { sleeps })
  })
  const sleeps = () => app.evaluate(() => (globalThis as unknown as { sleeps: boolean[] }).sleeps.splice(0))
  const frames = await Promise.all([act('save_frame', { resultId: rain, moment: 1.21 }, agent), act('save_frame', { resultId: rain }, agent)])
  expect(frames).toMatchObject([{ moment: 1.2 }, { moment: 5.96 }])
  // Twice if the one was done before the other began.
  expect((await sleeps()).join()).toMatch(/^false,true(,false,true)?$/)
  expect(await act('save_frame', { resultId: strange }, agent)).toBe('This Mac cannot play "strange.mov", so it gives no frames.')
  expect(await sleeps()).toEqual([false, true])
})

it('finds the next frame at once, however long one stands', async () => {
  await addVideo('Slides', 'hour.mp4', 'slides.mp4', 1700)
  await fit()
  await card('Slides').getByTitle('View large').click()
  const viewer = page.getByRole('dialog', { name: 'slides.mp4' })
  const video = viewer.locator('video')
  await expect.poll(() => video.evaluate((element) => (element as HTMLVideoElement).readyState)).toBe(4)
  await video.evaluate((element) => {
    let jumps = 0
    element.addEventListener('seeking', () => { element.dataset.jumps = String(++jumps) })
  })
  /** When the frame begins that is shown. There is one every ten seconds. */
  const begins = async () => Math.round(Number(await viewer.getByLabel('Position').inputValue()))
  await page.keyboard.press('.')
  await page.keyboard.press('Space')
  await expect.poll(() => video.evaluate((element) => (element as HTMLVideoElement).paused)).toBe(false)
  await page.keyboard.press('Space')
  await expect.poll(begins).toBe(10)
  expect(Number(await video.getAttribute('data-jumps'))).toBeLessThan(40)
  await page.keyboard.press(',')
  await expect.poll(begins).toBe(0)
  await page.keyboard.press('.')
  await expect.poll(begins).toBe(10)
  await page.keyboard.press('Escape')
})

it('finds the last frame also where the sound goes on after it, and in a video that is longer than it says', async () => {
  const last = async (file: string, x: number) => {
    const resultId = await addVideo(file, `${file}.mp4`, `${file}.mp4`, x)
    return (await act<{ moment: number }>('save_frame', { resultId })).moment
  }
  expect([await last('soundLonger', 1020), await last('beginsLater', 1360)]).toEqual([0.96, 2.46])
})

it('logged no errors', () => expect(errors).toEqual([]))
