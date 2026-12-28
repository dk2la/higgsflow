import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { beforeAll, expect, it } from 'vitest'
import type { Core } from '../../src/core'
import { emptyFolder } from '../core/helper'
import { rebuilt } from '../core/projectFileParts'
import { cubeGlb, SQUARE_IN_FILES } from '../media/models3d'
import { blenderStandIn } from '../standIn/blenderApp'
import { boardShown, cardOf, newProfile, openApp, screenshot } from './open'

/** Opens 3D models in a stand-in for Blender, like a user who has to show first where it is. The steps share one window. */
let app: ElectronApplication
let page: Page
let profile: string
let blender: Awaited<ReturnType<typeof blenderStandIn>>
const errors: string[] = []

const card = (name: string) => cardOf(page, name)
const shot = (name: string) => screenshot(page, `blender ${name}`)
const large = () => page.getByRole('dialog', { name: 'robot.glb' })
const notFound = () => page.getByRole('dialog', { name: 'Open in Blender' })
const button = (node: string) => card(node).locator('.result').first().getByTitle('Open in Blender')
const inProject = (...path: string[]) => join(profile, 'HiggsFlow', 'Film', ...path)
/** The file each start of Blender was given. */
const opened = async () => (await blender.starts()).map(({ imported }) => imported?.file)

/** Gives a file to the button of a Node, the way the dialog of the Mac would. */
async function add(node: string, name: string, content: Buffer | string) {
  const path = join(profile, 'from the user', name)
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, content)
  await card(node).locator('input[type="file"]').last().setInputFiles(path)
  await card(node).locator('.result').first().waitFor()
}
/** Has the dialog of the Mac answer with this place. */
async function choose(path: string) {
  await app.evaluate((_, path) => { (globalThis as { filesToChoose?: string[] }).filesToChoose = [path] }, path)
  await notFound().getByRole('button', { name: 'Choose…' }).click()
}
/** What an Action would change. */
const inCore = () => app.evaluate(async () => {
  const core = await (globalThis as unknown as { higgsflowCore: Promise<Core> }).higgsflowCore
  const { rows: { projects, nodes, results, runs }, steps } = await core.snapshot()
  return { projects, nodes, results, runs, steps, activity: await core.activity() }
})

beforeAll(async () => {
  ;({ profile } = await newProfile())
  // Not where the app looks.
  blender = await blenderStandIn(join(profile, "Anna's programs"))
  ;({ app, page } = await openApp(profile, errors))
  await boardShown(page)
  await page.getByTitle('New project').click()
  await page.getByLabel('Project name').fill('Film')
  await page.getByLabel('Project name').blur()
  await app.evaluate(async () => {
    const core = await (globalThis as unknown as { higgsflowCore: Promise<Core> }).higgsflowCore
    const projectId = (await core.snapshot()).rows.projects.at(-1)!.id
    const nodes = [['3d', "Anna's 1st -- robot"], ['3d', 'Square'], ['image', 'Picture']] as const
    for (const [index, [kind, name]] of nodes.entries()) {
      await core.run({ kind: 'user' }, 'add_node', { projectId, kind, name, x: index * 340, y: 0 })
    }
  })
  await card('Picture').waitFor()
  await page.locator('.react-flow__pane').click({ position: { x: 5, y: 5 } })
  await page.keyboard.press('f')
  await add("Anna's 1st -- robot", 'robot.glb', cubeGlb())
}, 90_000)

it('is offered for a 3D model that Blender can import, and for nothing else', async () => {
  for (const [name, content] of Object.entries(SQUARE_IN_FILES)) {
    const path = join(profile, 'from the user', name)
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, content)
  }
  await add('Square', 'square.obj', SQUARE_IN_FILES['square.obj'])
  await add('Picture', 'picture.png', SQUARE_IN_FILES['pictures/Paint #1.png'])
  await button("Anna's 1st -- robot").waitFor({ state: 'attached' })
  await button('Square').waitFor({ state: 'attached' })
  expect(await button('Picture').count()).toBe(0)
  await card("Anna's 1st -- robot").locator('.result').first().hover()
  await shot('1 on its node')

  // Beside the others also where a Result is small and has the most of them.
  const assets = page.getByRole('button', { name: /^Assets/ })
  await assets.click()
  const asset = page.getByRole('complementary', { name: 'Assets' }).locator('.result').filter({ has: page.getByTitle('Open in Blender') }).first()
  await asset.hover()
  await shot('1 among the Assets')
  const { width } = (await asset.boundingBox())!
  const tools = await asset.locator('.tools button').evaluateAll((all) => all.map((tool) => {
    const { left, right } = tool.getBoundingClientRect()
    const card = tool.closest('.result')!.getBoundingClientRect()
    return { title: (tool as HTMLElement).title, left: left - card.left, right: right - card.left }
  }))
  expect(tools.map(({ title }) => title)).toEqual(['Add to the board', 'Show in Finder', 'Open in Blender', 'Stop keeping', 'Move to Trash'])
  for (const { title, left, right } of tools) expect(left >= 0 && right <= width, `${title}: ${left} to ${right} of ${width}`).toBe(true)
  await assets.click()
})

it('is not offered for what was generated for practice, which is no 3D model', async () => {
  // Nothing is any more, so it comes with a Project from before: the example with one such Result.
  const path = join(await emptyFolder(), 'Example.higgsflow')
  const run = (action: string, input: unknown) => app.evaluate(async (_, [action, input]) => {
    const core = await (globalThis as unknown as { higgsflowCore: Promise<Core> }).higgsflowCore
    const outcome = await core.run({ kind: 'user' }, action, input)
    if (!outcome.ok) throw new Error(outcome.reason)
  }, [action, input] as const)
  await run('export_project', { id: 'example', path })
  await run('import_project', { path: await rebuilt(path, (all) => {
    const node = all.nodes.find(({ name }: { name: string }) => name === 'Anna')
    all.name = 'From before'
    all.nodes = [{ ...node, kind: '3d', name: 'Practice', modelId: 'tripo_3d' }]
    ;[all.links, all.attachedAssets] = [[], []]
    all.results = [{ ...all.results[0], nodeId: node.id, kind: '3d', practice: true, file: null, parts: [] }]
  }, ([data]) => [data!]) })
  const open = (project: string) => page.locator('.projects .row').filter({ hasText: project }).click()
  await open('From before')
  await card('Practice').locator('.cube').waitFor()
  await card('Practice').locator('.result').getByTitle('Move to Trash').waitFor({ state: 'attached' })
  expect(await button('Practice').count()).toBe(0)
  await open('Film')
  await card('Square').waitFor()
})

it('says that Blender is not there, and opens the model once the user has shown where it is', async () => {
  const before = await inCore()
  await card("Anna's 1st -- robot").getByTitle('View large').first().click()
  await large().getByRole('button', { name: 'Open in Blender' }).click()
  await notFound().getByText('Blender was not found').waitFor()
  await shot('2 not found')
  await page.keyboard.press('Escape')
  await notFound().waitFor({ state: 'detached' })
  // What was under it is still there.
  await large().getByRole('button', { name: 'Show in Finder' }).click()
  await expect.poll(() => app.evaluate(() => (globalThis as { shownInFinder?: string[] }).shownInFinder?.length)).toBe(1)

  await large().getByRole('button', { name: 'Open in Blender' }).click()
  await notFound().getByRole('button', { name: 'Get Blender' }).click()
  await expect.poll(() => app.evaluate(() => (globalThis as { openedLinks?: string[] }).openedLinks)).toEqual(['https://www.blender.org/download/'])
  await choose(join(profile, 'from the user', 'robot.glb'))
  await notFound().getByRole('alert').getByText('"robot.glb" is not a program that can be started').waitFor()
  await choose(blender.app)
  await notFound().waitFor({ state: 'detached' })
  await expect.poll(opened).toEqual([expect.stringMatching(/\/HiggsFlow\/Film\/Anna's 1st -- robot\.glb$/)])
  await shot('3 opening')
  const [start] = await blender.starts()
  expect(start).toMatchObject({ imported: { with: 'import_scene.gltf', beside: [] }, objects: ['Model'], exit: 0 })
  // The script is a file that another program can read, also when the app is packed.
  expect(await readFile(start!.args[3]!, 'utf8')).toBe(await readFile('src/main/importIntoBlender.py', 'utf8'))
  expect((await readFile(inProject("Anna's 1st -- robot.glb"))).equals(cubeGlb())).toBe(true)
  // Nothing in the Project, its Activity or what can be undone is any different.
  expect(await inCore()).toEqual(before)
  expect(await page.getByRole('alert').count()).toBe(0)
  await page.keyboard.press('Escape')
  await large().waitFor({ state: 'detached' })
})

it('opens a model of several files from their folder, with one press', async () => {
  await card('Square').locator('.result').first().hover()
  // Blender takes a while to appear, and a second press meanwhile does not start another one.
  await blender.is({ staysOpen: true })
  await button('Square').dblclick()
  await expect.poll(async () => (await opened()).slice(1)).toEqual([expect.stringMatching(/\/HiggsFlow\/Film\/Square\/square\.obj$/)])
  expect(await readFile(inProject('Square', 'square.mtl'), 'utf8')).toBe(SQUARE_IN_FILES['square.mtl'])
  process.kill((await blender.starts()).at(-1)!.pid)
})

it('says so when Blender cannot import the model, or its file is gone', async () => {
  await blender.is({ version: [3, 1, 0] })
  const notice = page.getByRole('alert')
  const press = async () => {
    await card("Anna's 1st -- robot").locator('.result').first().hover()
    await button("Anna's 1st -- robot").click()
  }
  await press()
  await notice.getByText("Blender could not import “Anna's 1st -- robot.glb”.").waitFor()
  await page.getByText('Opening in Blender…').waitFor({ state: 'detached' })
  await shot('4 not imported')
  await notice.getByTitle('Dismiss').click()
  await rename(inProject("Anna's 1st -- robot.glb"), join(profile, 'elsewhere.glb'))
  await press()
  await notice.getByText('The file of this Result is missing').waitFor()
  await rename(join(profile, 'elsewhere.glb'), inProject("Anna's 1st -- robot.glb"))
  await notice.getByTitle('Dismiss').click()
  expect(await blender.starts()).toHaveLength(3)
})

it('leaves Blender open when HiggsFlow is closed', async () => {
  await blender.is({ staysOpen: true })
  await card("Anna's 1st -- robot").locator('.result').first().hover()
  await button("Anna's 1st -- robot").click()
  await expect.poll(async () => (await blender.starts()).length).toBe(4)
  const { pid, exit, held } = (await blender.starts()).at(-1)!
  expect(exit).toBeNull()
  // Whoever started HiggsFlow would otherwise wait for Blender as well. HiggsFlow is for the Mac, and there it is so by itself.
  if (process.platform === 'darwin') expect(held).toEqual([])
  await app.close()
  // Fails if it is gone.
  process.kill(pid, 'SIGKILL')
  expect(errors).toEqual([])
})
