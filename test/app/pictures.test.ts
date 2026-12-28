import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { beforeAll, expect, it } from 'vitest'
import type { Core } from '../../src/core'
import { jobIs } from '../standIn'
import { noNetwork, noNetworkElsewhere } from '../standIn/failures'
import { boardShown, boardStill, cardOf, generateOn, newProfile, openApp, screenshot, type StandIn } from './open'

/** Makes pictures with the stand-in for Higgsfield's CLI, and quits in between. The steps depend on each other. */
let app: ElectronApplication
let page: Page
let profile: string
let cli: StandIn
const errors: string[] = []

const shot = (name: string) => screenshot(page, `pictures ${name}`)
const card = (name: string) => cardOf(page, name)
const waiting = (name: string) => card(name).locator('.waiting').allTextContents()
const note = (name: string, text: string) => card(name).locator('.note').filter({ hasText: text })

async function launch() {
  ;({ app, page } = await openApp(profile, errors))
  await boardShown(page)
}

/** Does Actions in the core, past the window. */
const act = (...asked: { action: string; input: unknown }[]) => app.evaluate(async (_, asked) => {
  const core = await (globalThis as unknown as { higgsflowCore: Promise<Core> }).higgsflowCore
  const outcome = await core.runTogether({ kind: 'user' }, asked)
  if (!outcome.ok) throw new Error(outcome.reason)
}, asked)
/** Shows the whole Board, with no Node selected. */
async function fit() {
  await page.locator('.react-flow__pane').click({ position: { x: 5, y: 5 } })
  await page.keyboard.press('f')
  await boardStill(page)
}
/** An Image Node with a text, out of the way of the others. */
async function add(name: string, y: number, variants: number) {
  const id = crypto.randomUUID()
  await act(
    { action: 'add_node', input: { id, projectId: 'example', kind: 'image', name, x: -420, y } },
    { action: 'write_text', input: { id, text: `${name} in the snow` } },
    { action: 'change_variants', input: { id, variants } },
  )
  await card(name).waitFor()
}
const sent = async () => (await cli.calls('generate create')).length
/** Higgsfield's ids of the Jobs somebody asked about, in the order in which that began. */
const jobs = async () => [...new Set((await cli.calls('generate get')).map((args) => args[2]!))]

beforeAll(async () => {
  ;({ profile, cli } = await newProfile())
  await launch()
}, 90_000)

it('marks placeholders from before, and generates nothing from them', async () => {
  // A Project where nothing was generated yet has used nothing, but nowhere does it say that generating is free.
  expect(await page.locator('.topbar').innerText()).not.toMatch(/placeholder|nothing is spent/i)
  await card('Scene 1').getByText('"Anna" is only a placeholder from practice', { exact: false }).waitFor()
  const marks = card('Anna').getByText('Practice', { exact: true })
  expect(await marks.count()).toBe(2)
  // Its title only appears if it notices the mouse.
  expect(await marks.first().evaluate((mark) => {
    const { x, y, width, height } = mark.getBoundingClientRect()
    return document.elementsFromPoint(x + width / 2, y + height / 2).includes(mark)
  })).toBe(true)
  expect(await sent()).toBe(0)
  await shot('1-practice')
})

it('shows each picture when it is ready, and says why another one does not come', async () => {
  await cli.answer('generate get', jobIs('in_progress'))
  await add('Fox', -260, 3)
  await generateOn(card('Fox')).click()
  await expect.poll(() => waiting('Fox')).toEqual(['Being generated…', 'Being generated…', 'Being generated…'])
  await expect.poll(jobs).toHaveLength(3)
  await shot('2-being-generated')
  const [first, second] = await jobs()
  await cli.answer(`generate get ${first}`, jobIs('completed'))
  await cli.answer(`generate get ${second}`, jobIs('nsfw'))
  await note('Fox', '1 of 3 results did not arrive: Higgsfield refused the content.').waitFor({ timeout: 20_000 })
  await card('Fox').locator('.result img').waitFor({ timeout: 20_000 })
  await expect.poll(() => card('Fox').locator('.result img').evaluateAll((all) => all.map((each) => (each as HTMLImageElement).naturalWidth > 0))).toEqual([true])
  expect(await waiting('Fox')).toEqual(['Being generated…'])
  expect(await card('Fox').getByText('Practice', { exact: true }).count()).toBe(0)
  await shot('3-one-ready')
  expect(await readFile(join(profile, 'HiggsFlow', 'Example rainy city', 'Fox.png'))).toEqual(await readFile(join(cli.files, 'fox.png')))
})

it('says what holds up a picture that is paid for', async () => {
  await cli.answer('generate get', noNetworkElsewhere)
  await note('Fox', 'No connection to Higgsfield. Nothing is lost: HiggsFlow keeps trying.').waitFor({ timeout: 45_000 })
  await shot('4-held-up')
}, 70_000)

it('brings what was sent after quitting, and does not send what had to wait', async () => {
  await cli.answer('generate get', jobIs('queued'))
  await add('Owl', 340, 4)
  await generateOn(card('Owl')).click()
  // One place is taken by the picture that is still being made.
  await expect.poll(() => waiting('Owl')).toEqual(['Being generated…', 'Being generated…', 'Being generated…', 'Waits for its turn'])
  await shot('5-waits-for-its-turn')
  await app.close()
  await cli.answer('generate get', null)
  await launch()
  await note('Owl', '1 of 4 results was not sent: HiggsFlow was closed before that. You can generate again.').waitFor({ timeout: 20_000 })
  await expect.poll(() => card('Owl').locator('.result').count()).toBe(3)
  await expect.poll(() => card('Fox').locator('.result').count()).toBe(2)
  await shot('6-after-quitting')
  expect(await sent()).toBe(3 + 3)
  expect(await jobs()).toHaveLength(3 + 3)
}, 90_000)

it('generates only what is missing, for the credits of that', async () => {
  await fit()
  await shot('7-one-is-missing')
  await card('Owl').getByRole('button', { name: /^Generate the missing one · 0\.\d+ credits$/ }).click()
  await expect.poll(() => card('Owl').locator('.result').count()).toBe(4)
  expect(await card('Owl').getByRole('button', { name: /^Generate the missing/ }).count()).toBe(0)
  expect(await sent()).toBe(3 + 3 + 1)
})

it('gives up on a picture whose file is wrong each time, and fetches it again when the user says so', async () => {
  // The pauses between ten tries take minutes.
  await app.evaluate(() => {
    const timers = process.getBuiltinModule('node:timers/promises')
    const { setTimeout: wait } = timers
    timers.setTimeout = ((ms: number, ...more: [undefined]) => wait(Math.min(ms, 20), ...more)) as typeof wait
    process.getBuiltinModule('node:module').syncBuiltinESMExports()
  })
  await writeFile(join(cli.files, 'page.png'), '<!doctype html><title>Try later</title>')
  await writeFile(join(cli.files, 'strange.png'), Buffer.from([1, 2, 3, 4, 250, 251, 252, 253, 254, 255]))
  await cli.answer('generate get', jobIs('completed', 'https://example.com/page.png'))
  await add('Elk', 900, 1)
  await fit()
  await generateOn(card('Elk')).click()
  await note('Elk', 'It can be fetched again, which takes no credits.').waitFor({ timeout: 45_000 })
  expect(await card('Elk').getByRole('button', { name: /^Generate the missing/ }).count()).toBe(0)
  await shot('8-given-up')
  await cli.answer('generate get', null)
  await card('Elk').getByRole('button', { name: 'Fetch it again' }).click()
  await card('Elk').locator('.result img').waitFor()
  await expect.poll(() => card('Elk').locator('.note').count()).toBe(0)

  // One in a form the app does not know is paid for too.
  await cli.answer('generate get', jobIs('completed', 'https://example.com/strange.png'))
  await generateOn(card('Elk')).click()
  await card('Elk').getByText('HiggsFlow cannot show this picture').waitFor({ timeout: 45_000 })
  await shot('9-unknown-form')
  await cli.answer('generate get', null)
  expect(await sent()).toBe(3 + 3 + 1 + 2)
}, 120_000)

it('does not send again what may have been sent, and says so', async () => {
  await cli.answer('generate create', noNetwork)
  await generateOn(card('Fox')).click()
  await note('Fox', 'It is not known whether Higgsfield made 3 of 3 results: No connection to Higgsfield. HiggsFlow does not send it again, because it may have cost credits.').waitFor({ timeout: 20_000 })
  await shot('10-unclear')
  const before = await sent()
  expect(before).toBe(3 + 3 + 1 + 2 + 3)
  await app.close()
  await cli.answer('generate create', null)
  await launch()
  await note('Fox', 'It is not known').waitFor()
  await generateOn(card('Fox')).waitFor()
  expect(await sent()).toBe(before)
}, 90_000)

it('logged no errors', () => expect(errors).toEqual([]))
