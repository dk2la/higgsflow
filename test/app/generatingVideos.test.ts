import { copyFile, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { beforeAll, expect, it } from 'vitest'
import type { Core } from '../../src/core'
import { jobIs } from '../standIn'
import { outOfRange } from '../standIn/failures'
import { boardShown, boardStill, cardOf, generateOn, newProfile, openApp, screenshot, type StandIn } from './open'

/** Makes videos with the stand-in for Higgsfield's CLI, and quits in between. The steps depend on each other. */
let app: ElectronApplication
let page: Page
let profile: string
let cli: StandIn
const errors: string[] = []

const media = (name: string) => join(import.meta.dirname, '..', 'media', name)
const shot = (name: string) => screenshot(page, `generating videos ${name}`)
const card = (name: string) => cardOf(page, name)
const button = (name: string, says: string) => card(name).getByRole('button', { name: `Generate · ${says}`, exact: true })
const going = (name: string) => card(name).getByRole('button', { name: /^Generating… · / })
const sent = () => cli.calls('generate create')
/** What the last question for a price held. */
const lastAsked = async () => (await cli.calls('generate cost')).at(-1)!.join(' ')
/** Where the files of the example Project are. */
const file = (name: string) => join(profile, 'HiggsFlow', 'Example rainy city', name)
const VIDEO = 'https://example.com/clip.mp4'

async function launch() {
  ;({ app, page } = await openApp(profile, errors))
  await boardShown(page)
}
/** Shows the whole Board, with no Node selected. */
async function fit() {
  await page.locator('.react-flow__pane').click({ position: { x: 5, y: 5 } })
  await page.keyboard.press('f')
  await boardStill(page)
}
/** Does Actions in the core, past the window. */
const act = (...asked: { action: string; input: unknown }[]) => app.evaluate(async (_, asked) => {
  const core = await (globalThis as unknown as { higgsflowCore: Promise<Core> }).higgsflowCore
  const outcome = await core.runTogether({ kind: 'user' }, asked)
  if (!outcome.ok) throw new Error(outcome.reason)
}, asked)

beforeAll(async () => {
  ;({ profile, cli } = await newProfile())
  for (const name of ['clip.mp4', 'unplayable.mov']) await copyFile(media(name), join(cli.files, name))
  await launch()
}, 90_000)

it('makes no video from the placeholders of the example, and says so', async () => {
  const says = '"Anna" is only a placeholder from practice, which HiggsFlow does not send to Higgsfield. Use a real one in its place.'
  await card('Scene 1').getByText(says).waitFor()
  // It is only said, until somebody wants to generate.
  expect(await card('Scene 1').getByRole('alert').count()).toBe(0)
  await shot('1-practice')
  await generateOn(card('Scene 1')).click()
  await expect.poll(() => card('Scene 1').getByRole('alert').getByRole('listitem').allTextContents()).toEqual(['Keep a result in "Max" first.', says])
  expect([await sent(), await cli.calls('upload')]).toEqual([[], []])
})

it('shows Credits that follow duration, resolution and mode', async () => {
  const id = crypto.randomUUID()
  await act(
    { action: 'add_node', input: { id, projectId: 'example', kind: 'video', name: 'Tram', x: 720, y: -420 } },
    { action: 'choose_model', input: { id, modelId: 'kling3_0' } },
    { action: 'write_text', input: { id, text: 'A tram in the rain' } },
    { action: 'add_file', input: { nodeId: id, port: 'start_image', path: media('fox.png') } },
  )
  await fit()
  await button('Tram', '10 credits').waitFor()
  await cli.answer('generate cost kling3_0', { json: { credits: 20 } })
  await card('Tram').getByLabel('duration').fill('10')
  await button('Tram', '20 credits').waitFor()
  expect(await lastAsked()).toContain('--duration 10 ')
  await cli.answer('generate cost kling3_0', { json: { credits: 25 } })
  await card('Tram').getByText('More settings').click()
  await card('Tram').getByLabel('mode').selectOption('pro')
  await button('Tram', '25 credits').waitFor()
  expect(await lastAsked()).toMatch(/--duration 10 .*--mode pro|--mode pro .*--duration 10 /)
  await cli.answer('generate cost seedance_2_0', { json: { credits: 60 } })
  await card('Scene 1').getByLabel('resolution').selectOption('1080p')
  await button('Scene 1', '60 credits').waitFor()
  expect(await lastAsked()).toContain('--resolution 1080p ')
  await shot('2-credits')
})

it('says how long a Run has been going on, also after the app was closed, and draws nothing else for that', async () => {
  await cli.answer('generate get', jobIs('in_progress'))
  await button('Tram', '25 credits').click()
  await expect.poll(() => going('Tram').textContent()).toBe('Generating… · under a minute')
  await expect.poll(async () => (await cli.calls('generate get')).length).toBeGreaterThan(0)
  await shot('3-under-a-minute')
  await app.close()
  await launch()
  // More than an hour goes by, and nobody looks meanwhile.
  await page.clock.install({ time: Date.now() + 65 * 60_000 })
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await expect.poll(() => going('Tram').textContent()).toBe('Generating… · 1 h 5 min')
  await fit()
  await shot('4-more-than-an-hour')
  await page.evaluate(() => {
    const seen: string[] = []
    const board = document.querySelector('.react-flow')!
    new MutationObserver((changes) => { for (const { target } of changes) seen.push((target as CharacterData).data ?? (target as Element).outerHTML) })
      .observe(board, { subtree: true, childList: true, characterData: true, attributes: true })
    Object.assign(window, { seen })
  })
  await page.clock.runFor(60_000)
  await expect.poll(() => going('Tram').textContent()).toBe('Generating… · 1 h 6 min')
  expect(await page.evaluate(() => (window as unknown as { seen: string[] }).seen)).toEqual(['1 h 6 min'])
  expect(await card('Tram').locator('.waiting').allTextContents()).toEqual(['Being generated…'])
}, 90_000)

it('brings a video whose Job outlasted two closings of the app, into the folder of the Project', async () => {
  await app.close()
  await cli.answer('generate get', jobIs('completed', VIDEO))
  await launch()
  await card('Tram').locator('.result img[alt="Tram"]').waitFor()
  await expect.poll(() => card('Tram').locator('.result img[alt="Tram"]').evaluate((image) => (image as HTMLImageElement).naturalWidth)).toBe(160)
  await button('Tram', '25 credits').waitFor()
  // The Model was described anew at the start, and nothing it was made from has changed.
  expect(await card('Tram').getByText('Outdated').count()).toBe(0)
  expect(await readFile(file('Tram.mp4'))).toEqual(await readFile(media('clip.mp4')))
  const jobs = await sent()
  expect(jobs).toHaveLength(1)
  expect(jobs[0]!.join(' ')).toMatch(/^generate create kling3_0 .*--start_image 00000000-0000-4000-8000-/)
  await fit()
  await shot('5-arrived')
  // It is a video like one of the user's own.
  await card('Tram').locator('.result').hover()
  await card('Tram').getByTitle('Play', { exact: false }).first().click()
  await expect.poll(() => card('Tram').locator('video').evaluate((video) => (video as HTMLVideoElement).currentTime)).toBeGreaterThan(0)
}, 90_000)

it('keeps a video that this Mac cannot play, and says so', async () => {
  await cli.answer('generate get', jobIs('completed', 'https://example.com/unplayable.mov'))
  await button('Tram', '25 credits').click()
  await card('Tram').getByText('This Mac cannot play this video').waitFor({ timeout: 30_000 })
  await card('Tram').locator('.missing').getByRole('button', { name: 'Show in Finder' }).waitFor()
  expect(await readFile(file('Tram.mov'))).toEqual(await readFile(media('unplayable.mov')))
  await shot('6-cannot-be-played')
})

it('says on the Node what only Higgsfield knew, before a Job is sent and after', async () => {
  const words = 'duration: Input should be less than or equal to 15'
  await cli.answer('generate create', outOfRange)
  const before = (await sent()).length
  await button('Tram', '25 credits').click()
  await card('Tram').getByText(`The result did not arrive: ${words}. You can generate again.`).waitFor()
  expect(await sent()).toHaveLength(before + 1)
  await cli.answer('generate cost kling3_0', outOfRange)
  await card('Tram').getByLabel('duration').fill('99')
  await card('Tram').getByText(`Credits not known: ${words}`).waitFor()
  await button('Tram', '? credits').click()
  await expect.poll(() => card('Tram').getByRole('alert').textContent()).toBe(`It is not known how many credits "Tram" takes, so nothing was sent. ${words}`)
  await shot('7-refused')
  expect(await sent()).toHaveLength(before + 1)
})

it('logged no errors', () => expect(errors).toEqual([]))
