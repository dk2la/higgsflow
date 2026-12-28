import { copyFile, readdir, readFile, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import type { ElectronApplication, Locator, Page } from 'playwright'
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest'
import type { AskedAction } from '../../src/core/actions'
import type { HiggsflowApi } from '../../src/preload'
import { boardShown, cardOf, newProfile, openApp, screenshot } from './open'

/**
 * Adds and plays small sounds like a user. The steps share one window and depend on each other. `steps.m4a` lasts six seconds: it
 * is loud for two, silent for two, and half as loud for the last two.
 */
let app: ElectronApplication
let page: Page
let profile: string
const errors: string[] = []

vi.setConfig({ testTimeout: 40_000 })
const media = (name: string) => join(import.meta.dirname, '..', 'media', name)
const card = (name: string) => cardOf(page, name)
const shot = (name: string) => screenshot(page, `sound ${name}`)
/** One Result on a Node, by the name of its file. */
const result = (node: string, name: string) => card(node).locator('.result').filter({ has: page.getByLabel(name, { exact: true }) })

/** Gives a file to the button with this title on a Node, the way the dialog of the Mac would. */
const choose = (node: string, path: string) => card(node).locator('input[type="file"]').last().setInputFiles(path)
/** A copy of `steps.m4a` with a name of its own. */
async function sound(name: string): Promise<string> {
  await copyFile(media('steps.m4a'), join(profile, name))
  return join(profile, name)
}
/** The files the app made to show Results, each with when it was written. */
async function kept(): Promise<Record<string, number>> {
  const folder = join(profile, 'previews')
  const names = await readdir(folder).catch(() => [])
  return Object.fromEntries(await Promise.all(names.map(async (name) => [name, (await stat(join(folder, name))).mtimeMs] as const)))
}
/** How high the shape of a sound is in the middle of each of its three parts, beside the highest place. */
const shapeOf = (within: Locator) => within.locator('.shape').first().evaluate((shape) => {
  const heights = [...shape.children].map((bar) => bar.getBoundingClientRect().height)
  return [1, 3, 5].map((sixth) => Math.round((heights[Math.floor((heights.length * sixth) / 6)]! / Math.max(...heights)) * 10) / 10)
})

/** Does Actions as the user, for what these steps do not test. */
async function run(ask: (projectId: string, nodeId: (name: string) => string) => AskedAction[]) {
  const [projectId, nodes] = await page.evaluate(async () => {
    const { rows } = await (window as unknown as { higgsflow: HiggsflowApi }).higgsflow.snapshot()
    return [rows.projects.at(-1)!.id, rows.nodes.map(({ id, name }) => [name, id] as const)]
  })
  const outcome = await page.evaluate((asked) => (window as unknown as { higgsflow: HiggsflowApi }).higgsflow.run(asked), ask(projectId, (name) => new Map(nodes).get(name)!))
  if (!outcome.ok) throw new Error(outcome.reason)
}
/** Shows the whole Board, with no Node selected. */
async function fit() {
  await page.locator('.react-flow__pane').click({ position: { x: 5, y: 5 } })
  await page.keyboard.press('f')
  await page.waitForTimeout(300)
}

beforeAll(async () => {
  ;({ profile } = await newProfile())
  ;({ app, page } = await openApp(profile, errors))
  await boardShown(page)
  await page.getByTitle('New project').click()
  await page.getByLabel('Project name').fill('Film')
  await run((projectId) => [
    { action: 'add_node', input: { projectId, kind: 'audio', name: 'Voice', x: 0, y: 0 } },
    { action: 'add_node', input: { projectId, kind: 'audio', name: 'Other', x: 340, y: 0 } },
    { action: 'add_node', input: { projectId, kind: 'video', name: 'Take', x: 680, y: 0 } },
  ])
  await card('Take').waitFor()
  await run((_, nodeId) => [{ action: 'choose_model', input: { id: nodeId('Take'), modelId: 'seedance_2_0' } }])
  await fit()
}, 90_000)

afterEach(async ({ task }) => {
  if (task.result?.state === 'fail') await shot(`failed: ${task.name}`)
})

afterAll(async () => {
  await app?.close()
  if (profile) await rm(profile, { recursive: true, force: true })
}, 30_000)

it('adds a sound of the user, and shows its shape and length, which are worked out once and not kept in the Project', async () => {
  await choose('Voice', await sound('line.m4a'))
  await result('Voice', 'line.m4a').getByText('0:06').waitFor()
  expect(await shapeOf(result('Voice', 'line.m4a'))).toEqual([1, 0, 0.5])
  const folder = join(profile, 'HiggsFlow', 'Film')
  expect(await readdir(folder)).toEqual(['Voice.m4a'])
  expect(await readFile(join(folder, 'Voice.m4a'))).toEqual(await readFile(media('steps.m4a')))
  await expect.poll(async () => Object.keys(await kept())).toHaveLength(1)
  await shot('1 shape')

  const made = await kept()
  const shownAgain = () => result('Voice', 'line.m4a').getByText('0:06').waitFor()
  await page.reload()
  await shownAgain()
  expect(await shapeOf(result('Voice', 'line.m4a'))).toEqual([1, 0, 0.5])
  expect(await kept()).toEqual(made)
  // It can be worked out again at any time.
  await rm(join(profile, 'previews'), { recursive: true })
  await page.reload()
  await shownAgain()
  await expect.poll(async () => Object.keys(await kept())).toEqual(Object.keys(made))
})

it('logged no errors', () => expect(errors).toEqual([]))
