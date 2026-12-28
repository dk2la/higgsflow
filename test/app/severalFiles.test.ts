import { mkdtemp, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { _electron, type ElectronApplication, type Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { Core } from '../../src/core'
import { mediaUrl } from '../../src/shared/connection'
import { emptyFolder } from '../core/helper'
import { rebuilt } from '../core/projectFileParts'
import { standIn } from '../standIn'

/** Looks at a 3D model of several files in the built app. The window is never shown. */
let app: ElectronApplication
let page: Page
let profile: string
const errors: string[] = []

// A real one, so that the window can draw it.
const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')

beforeAll(async () => {
  profile = await mkdtemp(join(tmpdir(), 'higgsflow-parts-'))
  const cli = await standIn(join(profile, 'programs'))
  const env = { ...process.env, HIGGSFLOW_USER_DATA: profile, HIGGSFLOW_FILES: join(profile, 'HiggsFlow'), HIGGSFLOW_PROGRAMS: cli.folder, HIGGSFLOW_UNSEEN: '1' }
  app = await _electron.launch({ args: ['.'], env: env as Record<string, string> })
  page = await app.firstWindow()
  page.setDefaultTimeout(10_000)
  page.on('pageerror', (error) => errors.push(error.message))
  await page.waitForSelector('.react-flow__node', { timeout: 30_000 })
}, 60_000)

afterAll(async () => {
  await app?.close()
  if (profile) await rm(profile, { recursive: true, force: true })
}, 30_000)

/** Does an Action in the core, past the window. */
const run = (action: string, input: unknown) => app.evaluate(async (_, [action, input]) => {
  const core = await (globalThis as unknown as { higgsflowCore: Promise<Core> }).higgsflowCore
  const outcome = await core.run({ kind: 'user' }, action, input)
  if (!outcome.ok) throw new Error(outcome.reason)
  return (await core.snapshot()).rows.results.at(-1)!.id
}, [action, input] as const)

it('gives the window every file of a 3D model, and says which one is missing until it is back', async () => {
  // Nothing in the app delivers such a Result yet, so the example is exported and made into one.
  const path = join(await emptyFolder(), 'Example.higgsflow')
  await run('export_project', { id: 'example', path })
  const id = await run('import_project', { path: await rebuilt(path, (all) => {
    const [node, result] = [all.nodes.find(({ name }: { name: string }) => name === 'Anna'), all.results[0]]
    all.name = 'Robots'
    all.nodes = [{ ...node, kind: '3d', name: 'Robot', modelId: 'tripo_3d' }]
    ;[all.links, all.attachedAssets] = [[], []]
    all.results = [{ ...result, nodeId: node.id, kind: '3d', name: 'Robot', file: 'Robot/scene.gltf', parts: ['Robot/scene.bin', 'Robot/Skin.JPEG', 'Robot/textures/Wood 1#.png'] }]
  }, ([data]) => [data!, ...Object.entries({ 'scene.gltf': '{}', 'scene.bin': 'points', 'Skin.JPEG': PIXEL, 'textures/Wood 1#.png': PIXEL }).map(
    ([name, content]) => ({ name: `media/Robot/${name}`, content: Buffer.from(content) }),
  )]) })
  const folder = join(profile, 'HiggsFlow', 'Robots', 'Robot')
  await page.locator('.projects .row').filter({ hasText: 'Robots' }).click()
  const result = page.locator('.react-flow__node .result')
  // The files are not real, so that is what the app says of a model that has them all.
  const complete = result.getByText('HiggsFlow cannot show this 3D model')
  await complete.waitFor()
  expect(await result.getByText('File is missing').count()).toBe(0)

  // From the address of the file to show, a viewer finds the others by what that file calls them.
  const drawn = (address: string) => page.evaluate(async ([from, name]) => {
    const image = new Image()
    image.src = new URL(name!, from).href
    return image.decode().then(() => image.naturalWidth, () => 0)
  }, [mediaUrl(id, 'scene.gltf'), address])
  for (const other of ['textures/Wood%201%23.png', 'Skin.JPEG']) expect(await drawn(other), other).toBe(1)
  await writeFile(join(folder, 'mine.png'), PIXEL)
  for (const other of ['mine.png', '../mine.png', 'textures/../../mine.png', '..%2F..%2FExample rainy city%2FAnna.svg']) expect(await drawn(other), other).toBe(0)

  const comeBack = () => page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await rename(join(folder, 'textures'), join(profile, 'away'))
  await comeBack()
  await result.getByTitle('Not in the folder of the project: Robot/textures/Wood 1#.png').getByText('File is missing').waitFor()
  if (process.env.HIGGSFLOW_SCREENSHOTS) await page.screenshot({ path: join(process.env.HIGGSFLOW_SCREENSHOTS, 'part-missing.png') })
  await rename(join(profile, 'away'), join(folder, 'textures'))
  await comeBack()
  await complete.waitFor()
  expect(errors).toEqual([])
}, 60_000)
