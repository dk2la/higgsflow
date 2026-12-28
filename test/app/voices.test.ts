import type { ElectronApplication, Page } from 'playwright'
import { beforeAll, expect, it, vi } from 'vitest'
import type { AskedAction } from '../../src/core/actions'
import type { HiggsflowApi } from '../../src/preload'
import { noNetwork } from '../standIn/failures'
import { boardShown, cardOf, newProfile, openApp, screenshot, type StandIn } from './open'

/** Chooses voices like a user. The steps share one window and depend on each other. Those there are come from `voices-list.json`. */
let app: ElectronApplication
let page: Page
let profile: string
let cli: StandIn
const errors: string[] = []

const shot = (name: string) => screenshot(page, `voices ${name}`)
const card = (name: string) => cardOf(page, name)
const field = (name: string) => card(name).getByRole('group', { name: 'voice', exact: true })
const picker = (name: string) => field(name).getByTitle('Choose voice')
const option = (name: string) => field('Line').getByRole('option', { name })

const snapshot = () => page.evaluate(() => (window as unknown as { higgsflow: HiggsflowApi }).higgsflow.snapshot())
/** Does Actions as the user, for what these steps do not test. */
async function run(asked: AskedAction[]) {
  const outcome = await page.evaluate((all) => (window as unknown as { higgsflow: HiggsflowApi }).higgsflow.run(all), asked)
  if (!outcome.ok) throw new Error(outcome.reason)
}
const idOf = async (name: string) => (await snapshot()).rows.nodes.find((node) => node.name === name)!.id
const chooseModel = async (name: string, modelId: string) => run([{ action: 'choose_model', input: { id: await idOf(name), modelId } }])

/** Half a minute of a quiet tone, so that it does not end before a slow computer has paused it. */
function tone(): Buffer {
  const rate = 8000
  const samples = Buffer.from(Array.from({ length: 30 * rate }, (_, at) => 128 + Math.round(8 * Math.sin(at / 3))))
  const head = Buffer.alloc(44)
  head.write('RIFF', 0); head.writeUInt32LE(36 + samples.length, 4); head.write('WAVEfmt ', 8); head.writeUInt32LE(16, 16)
  head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22); head.writeUInt32LE(rate, 24); head.writeUInt32LE(rate, 28)
  head.writeUInt16LE(1, 32); head.writeUInt16LE(8, 34); head.write('data', 36); head.writeUInt32LE(samples.length, 40)
  return Buffer.concat([head, samples])
}

async function launch() {
  ;({ app, page } = await openApp(profile, errors))
  await boardShown(page)
}

beforeAll(async () => {
  ;({ profile, cli } = await newProfile())
  await launch()
  await page.getByTitle('New project').click()
  await page.getByLabel('Project name').fill('Film')
  // Once it has its name, it is there.
  const projectId = await vi.waitFor(async () => {
    const { id, name } = (await snapshot()).rows.projects.at(-1)!
    if (name !== 'Film') throw new Error('The Project is not there yet')
    return id
  }, { timeout: 10_000 })
  const id = crypto.randomUUID()
  await run([
    { action: 'add_node', input: { id, projectId, kind: 'audio', name: 'Line', x: 0, y: 0 } },
    { action: 'choose_model', input: { id, modelId: 'qwen_audio_tts' } },
    { action: 'write_text', input: { id, text: 'Hold the door!' } },
  ])
  await picker('Line').waitFor()
})

it('finds a voice by its name and chooses it with one undo', async () => {
  expect(await picker('Line').textContent()).toBe('Choose a voice')
  await card('Line').getByText('Set "voice" first.').waitFor()
  await picker('Line').click()
  await option('Alder').waitFor()
  expect(await field('Line').getByRole('option').allTextContents()).toEqual(['Alder', 'Birch', 'Clover', 'Dahlia', 'Elm', 'Fern', 'Grandmamine', 'Anna, whisperingmine'])
  await shot('1-list')
  await page.keyboard.type('mine')
  await expect.poll(() => field('Line').getByRole('option').count()).toBe(2)
  await page.keyboard.type(' grand')
  await expect.poll(() => field('Line').getByRole('option').count()).toBe(1)
  await page.keyboard.press('Enter')
  await expect.poll(() => picker('Line').textContent()).toBe('Grandma')
  await card('Line').getByText('Set "voice" first.').waitFor({ state: 'detached' })
  expect((await snapshot()).rows.nodes.find(({ name }) => name === 'Line')!.voice).toMatchObject({ name: 'Grandma', type: 'element' })

  await page.locator('.react-flow__pane').click({ position: { x: 5, y: 5 } })
  await page.keyboard.press('ControlOrMeta+z')
  await expect.poll(() => picker('Line').textContent()).toBe('Choose a voice')
  await page.keyboard.press('ControlOrMeta+Shift+z')
  await expect.poll(() => picker('Line').textContent()).toBe('Grandma')
  await shot('2-chosen')
})

it('shows those used last first, and opens the list from the command menu', async () => {
  await card('Line').locator('header .dot').click()
  await page.keyboard.press('ControlOrMeta+K')
  await page.keyboard.type('choose voice')
  await page.keyboard.press('Enter')
  await field('Line').getByRole('group', { name: 'Used last' }).waitFor()
  expect((await field('Line').getByRole('option').allTextContents()).slice(0, 2)).toEqual(['Grandmamine', 'Alder'])
  expect(await field('Line').getByRole('option', { selected: true }).textContent()).toBe('Grandmamine')
  await shot('3-used-last')
})

it('plays an example of a voice that has one, until the list is closed', async () => {
  // It would be on the web, where no test goes.
  await app.evaluate(({ net }, sound) => {
    const test = globalThis as unknown as { asked: string[] }
    test.asked = []
    net.fetch = async (address) => {
      test.asked.push(String(address))
      return new Response(Buffer.from(sound, 'base64'), { headers: { 'content-type': 'audio/wav' } })
    }
  }, tone().toString('base64'))
  expect(await field('Line').getByTitle(/^Hear/).count()).toBe(1)
  await field('Line').getByTitle('Hear Clover').click()
  await field('Line').getByTitle('Pause').waitFor()
  const audio = page.locator('audio')
  await expect.poll(() => audio.evaluate((element: HTMLAudioElement) => element.currentTime)).toBeGreaterThan(0.1)
  expect(await app.evaluate(() => (globalThis as unknown as { asked: string[] }).asked[0])).toBe('https://example.com/clover.mp3')
  await shot('4-example')
  await field('Line').getByTitle('Pause').click()
  await field('Line').getByTitle('Hear Clover').waitFor()
  await field('Line').getByTitle('Hear Clover').click()
  await field('Line').getByTitle('Pause').waitFor()
  // It chooses nothing.
  await page.keyboard.press('Escape')
  await audio.waitFor({ state: 'detached' })
  expect(await picker('Line').textContent()).toBe('Grandma')
})

it('shows the list of the Model instead, if it has one, and no voice where that is possible', async () => {
  await chooseModel('Line', 'inworld_text_to_speech')
  await expect.poll(() => picker('Line').textContent()).toBe('Choose a voice')
  // Only one field asks for it.
  expect(await field('Line').count()).toBe(1)
  expect(await card('Line').locator('.settings label').filter({ hasText: /^voice/ }).count()).toBe(0)
  await picker('Line').click()
  const names = await field('Line').getByRole('option').allTextContents()
  expect(names.length).toBeGreaterThan(100)
  expect(names).not.toContain('Grandmamine')
  await field('Line').getByRole('combobox').fill(names[4]!)
  await field('Line').getByRole('option', { name: names[4]!, exact: true }).click()
  await expect.poll(() => picker('Line').textContent()).toBe(names[4])

  await chooseModel('Line', 'seed_audio')
  // The voice of a character stays with it.
  await expect.poll(() => picker('Line').textContent()).toBe('Grandma')
  await picker('Line').click()
  await option('No voice').click()
  await expect.poll(() => picker('Line').textContent()).toBe('No voice')
  await chooseModel('Line', 'sonilo_music')
  await field('Line').waitFor({ state: 'detached' })
})

it('names a voice without a connection, and shows it as missing once Higgsfield no longer lists it', async () => {
  await chooseModel('Line', 'qwen_audio_tts')
  await picker('Line').click()
  await option('Anna, whispering').click()
  await expect.poll(() => picker('Line').textContent()).toBe('Anna, whispering')
  await cli.answer('voices list', noNetwork)
  await app.close()
  await launch()
  await expect.poll(() => picker('Line').textContent()).toBe('Anna, whispering')
  await picker('Line').click()
  await expect.poll(() => field('Line').getByRole('option').count()).toBe(8)
  await page.keyboard.press('Escape')

  await cli.answer('voices list', { json: { cursor: null, items: [{ id: 'other', name: 'Alder', voice_type: 'preset', status: 'completed' }] } })
  // Opening the list reads it again.
  await picker('Line').click()
  await expect.poll(() => picker('Line').textContent()).toBe('Anna, whisperingmissing')
  await card('Line').getByText('The voice "Anna, whispering" is gone or belongs to another account. Choose another one.').waitFor()
  await card('Line').locator('.node.failed').waitFor()
  await page.keyboard.press('Escape')
  await shot('5-missing')
})

it('reads the voices again when the user chooses another workspace', async () => {
  await cli.answer('voices list', null)
  await cli.answer('workspace set', {})
  await page.locator('.status').getByRole('button', { name: 'models from Higgsfield' }).click()
  const place = page.getByRole('dialog', { name: 'Higgsfield', exact: true })
  await place.getByRole('radio', { name: 'Workspace without a name' }).click()
  // Without opening the list.
  await expect.poll(() => picker('Line').textContent()).toBe('Anna, whispering')
  expect(await cli.calls('workspace set')).toHaveLength(1)
  await page.keyboard.press('Escape')
})

it('logged no errors', () => expect(errors).toEqual([]))
