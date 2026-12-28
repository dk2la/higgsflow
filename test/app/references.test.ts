import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { beforeAll, expect, it } from 'vitest'
import type { Core } from '../../src/core'
import { noNetwork, unknownFile } from '../standIn/failures'
import { boardShown, boardStill, cardOf, generateOn, newProfile, openApp, screenshot, type StandIn } from './open'

/** Makes pictures from others with the stand-in for Higgsfield's CLI, and quits in between. The steps depend on each other. */
let app: ElectronApplication
let page: Page
let profile: string
let cli: StandIn
const errors: string[] = []

const shot = (name: string) => screenshot(page, `references ${name}`)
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
/** An Image Node with a text, out of the way of the others. Returns its id. */
async function add(name: string, y: number, variants = 1) {
  const id = crypto.randomUUID()
  await act(
    { action: 'add_node', input: { id, projectId: 'example', kind: 'image', name, x: -420, y } },
    { action: 'choose_model', input: { id, modelId: 'gpt_image_2_5' } },
    { action: 'write_text', input: { id, text: `${name} in the snow` } },
    { action: 'change_variants', input: { id, variants } },
  )
  await card(name).waitFor()
  return id
}
/** Puts a picture of the user's own into its Port, each with a content of its own. Returns the id of the Result. */
async function useOwn(nodeId: string, file: string) {
  const [id, path] = [crypto.randomUUID(), join(profile, file)]
  await writeFile(path, Buffer.concat([await readFile(join(cli.files, 'fox.png')), Buffer.from(file)]))
  await act({ action: 'add_file', input: { id, nodeId, port: 'image_references', path } })
  return id
}
const sent = () => cli.calls('generate create')
/** The ids of files each Job was sent with. */
const references = async () => (await sent()).map((args) => args.filter((_, index) => args[index - 1] === '--image_references'))
const uploads = async () => (await cli.calls('upload create')).map(([, , path]) => path!.split('/').at(-1))
const arrived = (name: string, count: number) => expect.poll(() => card(name).locator('.result').count(), { timeout: 20_000 }).toBe(count)
const ID = (end: string) => `00000000-0000-4000-8000-0000000000${end}`

let fox: string
let owl: string

beforeAll(async () => {
  ;({ profile, cli } = await newProfile())
  await launch()
}, 90_000)

it('uploads a picture only when Generate is pressed, shows that, and does it once for all variants', async () => {
  fox = await add('Fox', -260, 2)
  await useOwn(fox, 'me.png')
  await generateOn(card('Fox')).waitFor()
  expect(await cli.calls('upload')).toEqual([])
  await cli.answer('upload create', { waits: true })
  await generateOn(card('Fox')).click()
  await expect.poll(() => waiting('Fox')).toEqual(['Uploading files…', 'Uploading files…'])
  await expect.poll(uploads).toEqual(['me.png'])
  await page.keyboard.press('f')
  await boardStill(page)
  await shot('1-uploading')
  expect(await sent()).toEqual([])
  await cli.answer('upload create', { json: { id: ID('b1') } })
  await arrived('Fox', 2)
  expect(await references()).toEqual([[ID('b1')], [ID('b1')]])
  expect(await uploads()).toEqual(['me.png'])
  await shot('2-made-from-it')
})

it('sends nothing when the app is closed while a picture is uploaded', async () => {
  owl = await add('Owl', 340)
  await useOwn(owl, 'you.png')
  await cli.answer('upload create', { hangs: true })
  await generateOn(card('Owl')).click()
  await expect.poll(() => waiting('Owl')).toEqual(['Uploading files…'])
  await expect.poll(uploads).toEqual(['me.png', 'you.png'])
  await app.close()
  expect(await cli.running('upload create')).toBe(0)
  await launch()
  await note('Owl', 'The result was not sent: HiggsFlow was closed before that. You can generate again.').waitFor()
  await shot('3-closed-meanwhile')
  expect(await sent()).toHaveLength(2)
}, 90_000)

it('says why a picture could not be uploaded', async () => {
  await cli.answer('upload create', noNetwork)
  await generateOn(card('Owl')).click()
  await note('Owl', 'The result was not sent: "you.png" could not be uploaded to Higgsfield. No connection to Higgsfield. You can generate again.').waitFor()
  await shot('4-no-connection')
  expect(await sent()).toHaveLength(2)
})

it('names a picture that Higgsfield made by its Job, also after a restart', async () => {
  const [made] = await app.evaluate(async (_, nodeId) => {
    const core = await (globalThis as unknown as { higgsflowCore: Promise<Core> }).higgsflowCore
    const { rows: { results } } = await core.snapshot()
    return results.filter((result) => result.nodeId === nodeId).map(({ id }) => id)
  }, fox)
  const cat = await add('Cat', 900)
  await act({ action: 'put_in_port', input: { nodeId: cat, resultId: made } })
  const before = (await uploads()).length
  // Its button is below the window until then. A click on it makes the Board jump, and may be lost.
  await page.keyboard.press('f')
  await boardStill(page)
  await generateOn(card('Cat')).click()
  await arrived('Cat', 1)
  // Both variants of the stand-in are the same picture, so it is the id of either.
  const jobs = [...new Set((await cli.calls('generate get')).map((args) => args[2]))]
  expect(jobs).toContain((await references()).at(-1)![0])
  expect(await uploads()).toHaveLength(before)
})

it('uploads a picture again when Higgsfield no longer has it, and goes on', async () => {
  await cli.answer('upload create', { json: { id: ID('b2') } })
  const before = { sent: (await sent()).length, uploads: (await uploads()).length }
  await cli.answer('generate create', { ...unknownFile('Image input'), afterwards: { 'generate create': null } })
  await act({ action: 'change_variants', input: { id: fox, variants: 1 } })
  await generateOn(card('Fox')).click()
  await arrived('Fox', 3)
  expect((await references()).slice(before.sent)).toEqual([[ID('b1')], [ID('b2')]])
  expect((await uploads()).slice(before.uploads)).toEqual(['me.png'])
})

it('logged no errors', () => expect(errors).toEqual([]))
