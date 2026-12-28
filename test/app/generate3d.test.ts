import { readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { beforeAll, expect, it } from 'vitest'
import type { Core } from '../../src/core'
import { CUBE_IN_FILES, cubeGlb } from '../media/models3d'
import { zipOf } from '../media/zip'
import { jobIs } from '../standIn'
import { boardShown, boardStill, cardOf, generateOn, newProfile, openApp, screenshot, type StandIn } from './open'

/** Generates 3D models with the stand-in for Higgsfield's CLI, and changes one with another Model. The steps share one window. */
let app: ElectronApplication
let page: Page
let profile: string
let cli: StandIn
const errors: string[] = []
const film = crypto.randomUUID()

const card = (name: string) => cardOf(page, name)
const at = (name: string) => `https://example.com/${name}?key=secret`
const folder = () => join(profile, 'HiggsFlow', 'Film')

/** Does Actions in the core, past the window. */
const act = (...asked: { action: string; input: unknown }[]) => app.evaluate(async (_, asked) => {
  const core = await (globalThis as unknown as { higgsflowCore: Promise<Core> }).higgsflowCore
  const outcome = await core.runTogether({ kind: 'user' }, asked)
  if (!outcome.ok) throw new Error(outcome.reason)
}, asked)
async function add(name: string, x: number, modelId: string, text = '') {
  const id = crypto.randomUUID()
  await act(
    { action: 'add_node', input: { id, projectId: film, kind: '3d', name, x, y: 0 } },
    { action: 'choose_model', input: { id, modelId } },
    ...(text ? [{ action: 'write_text', input: { id, text } }] : []),
  )
  await card(name).waitFor()
  return id
}
async function shot(name: string) {
  await page.keyboard.press('f')
  await boardStill(page)
  await screenshot(page, `generate 3d ${name}`)
}
/** Waits until a Node shows a picture of its 3D model. */
const drawn = (name: string) => card(name).locator('.result img[src]').first().waitFor({ timeout: 30_000 })

let robot: string

beforeAll(async () => {
  ;({ profile, cli } = await newProfile())
  for (const [name, content] of Object.entries({
    'robot.glb': cubeGlb(), 'castle.zip': await zipOf({ ...CUBE_IN_FILES, 'castle.fbx': 'Kaydara FBX Binary  \0' }), 'bones.glb': cubeGlb(),
  })) await writeFile(join(cli.files, name), content)
  ;({ app, page } = await openApp(profile, errors))
  await boardShown(page)
  await act({ action: 'create_project', input: { id: film, name: 'Film' } })
  await page.locator('.projects .row').filter({ hasText: 'Film' }).click()
}, 90_000)

it('makes a 3D model from a text and shows it', async () => {
  robot = await add('Robot', 0, 'tripo_3d', 'a small robot')
  await cli.answer('generate get', jobIs('completed', at('robot.glb')))
  await generateOn(card('Robot')).click()
  await drawn('Robot')
  expect(await readFile(join(folder(), 'Robot.glb'))).toEqual(cubeGlb())
  await card('Robot').locator('.result').getByTitle('Open in Blender').waitFor({ state: 'attached' })
  expect(await card('Robot').locator('.cube').count()).toBe(0)
})

it('shows a model that comes as an archive with its pictures, and keeps every file of it', async () => {
  await add('Castle', 340, 'tripo_3d', 'a castle')
  await cli.answer('generate get', jobIs('completed', at('castle.zip')))
  await generateOn(card('Castle')).click()
  await drawn('Castle')
  expect((await readdir(folder())).toSorted()).toEqual(['Castle', 'Robot.glb'])
  expect((await readdir(join(folder(), 'Castle'))).toSorted()).toEqual(['castle.fbx', 'points.bin', 'scene.gltf', 'textures'])
  await shot('1-made')
})

it('gives a kept model to one that changes it, by the address it has now', async () => {
  await card('Robot').locator('.result').hover()
  await card('Robot').locator('.result').getByTitle('Keep', { exact: true }).click()
  const bones = await add('Bones', 680, '3d_rigging')
  await act({ action: 'link', input: { from: robot, to: bones } })
  // Of the Job that made the robot. Every Job of the stand-in has an id of its own.
  const [made] = (await cli.calls('generate get')).map((args) => args[2]!)
  await cli.answer('generate get', jobIs('completed', at('bones.glb')))
  await cli.answer(`generate get ${made}`, jobIs('completed', at('robot.glb')))
  await generateOn(card('Bones')).click()
  await drawn('Bones')
  const sent = (await cli.calls('generate create')).at(-1)!
  expect(sent.slice(0, 3)).toEqual(['generate', 'create', '3d_rigging'])
  expect(sent[sent.indexOf('--model_url') + 1]).toBe(at('robot.glb'))
  expect(await cli.calls('upload')).toEqual([])
  expect(await page.content()).not.toContain('example.com')
  await shot('2-changed')
})

it('says on the Node that a model of the user’s own cannot be changed there, and what a Model needs that the app does not support', async () => {
  const path = join(profile, 'mine.glb')
  await writeFile(path, cubeGlb())
  const own = await add('Mine', 1020, '3d_rigging')
  await act({ action: 'add_file', input: { nodeId: own, port: 'model_url', path } })
  await card('Mine').getByText('"mine.glb" is a file of your own, and Higgsfield’s CLI cannot upload 3D models. Use one that Higgsfield generated.').waitFor()
  await add('Dance', 1360, 'meshy_multi_animation')
  await card('Dance').getByText(/ needs .*, which HiggsFlow does not support\. Choose another model\./).waitFor()
  await shot('3-refused')
  const before = (await cli.calls('generate create')).length
  for (const name of ['Mine', 'Dance']) await card(name).getByRole('button', { name: /^Generate/ }).click()
  await shot('4-pressed')
  expect(await cli.calls('generate create')).toHaveLength(before)
  expect(await cli.calls('upload')).toEqual([])
})

it('logged no errors', () => expect(errors).toEqual([]))
