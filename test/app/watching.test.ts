import type { ElectronApplication, Page } from 'playwright'
import { beforeAll, expect, it } from 'vitest'
import type { Core } from '../../src/core'
import { enterAt } from '../agents/helper'
import { boardShown, cardOf, newProfile, openApp, screenshot } from './open'

/** The user watches a real MCP client work. The steps share one window, which is never shown, and depend on each other. */
let app: ElectronApplication
let page: Page
const errors: string[] = []
let agent: Awaited<ReturnType<typeof enterAt>>
let projectId: string
let access: { address: string; secret: string }

const NAME = 'Claude at home'
const shot = (name: string) => screenshot(page, `watching ${name}`)
const card = (name: string) => cardOf(page, name)
const markOn = (name: string) => card(name).locator('.agent-mark')
/** Does something and waits for the Agent's name on these Nodes. It looks from the start, because the names stay only for seconds. */
const marks = async <T>(names: string[], work: () => Promise<T>) =>
  (await Promise.all([work(), ...names.map((name) => markOn(name).getByText(NAME, { exact: true }).waitFor({ state: 'attached' }))]))[0]
/** The strip that says who works. */
const atWork = () => page.getByRole('list', { name: 'Agents at work' })
const panel = () => page.getByRole('complementary', { name: 'Activity' })
/** Every entry as the user reads it. */
const entries = () => panel().locator('.entry').allInnerTexts()
const view = () => page.locator('.react-flow__viewport').getAttribute('style')
const clickBoard = () => page.locator('.react-flow__pane').click({ position: { x: 20, y: 500 } })
/** Whether the user sees all of a Node. */
const isInView = async (name: string) => {
  const [box, area] = [await card(name).boundingBox(), (await page.locator('.board').boundingBox())!]
  return box !== null && box.x >= area.x && box.y >= area.y && box.x + box.width <= area.x + area.width && box.y + box.height <= area.y + area.height
}
interface Added { result: { id: string } }
const add = async (name: string, x: number, y: number, into = projectId) =>
  (await agent.read<Added>('add_node', { projectId: into, kind: 'text', name, x, y })).result.id

/** Every step connects anew, because a client ends with its test. */
const connect = async () => { agent = await enterAt(access.address, access.secret) }

beforeAll(async () => {
  const { profile } = await newProfile()
  ;({ app, page } = await openApp(profile, errors))
  await boardShown(page)
  await page.getByRole('button', { name: 'Connect an agent' }).click()
  const dialog = page.getByRole('dialog', { name: 'Connect an agent' })
  await dialog.getByRole('button', { name: 'Another program' }).click()
  await dialog.getByLabel('Name').fill(NAME)
  await dialog.getByRole('button', { name: 'Connect', exact: true }).click()
  await dialog.locator('pre').nth(1).waitFor()
  const [address, secret] = await dialog.locator('pre').allInnerTexts()
  access = { address: address!, secret: secret! }
  await page.keyboard.press('Escape')
}, 90_000)

it('names the Agent on the Nodes it changes, while the user goes on typing in another one', async () => {
  await connect()
  expect(await atWork().count()).toBe(0)
  const { open } = await agent.read<{ open: { id: string } }>('list_projects')
  projectId = open.id
  await atWork().getByText(`${NAME} is working`).waitFor()

  const field = card('Scenario').getByLabel('Text')
  await field.fill('')
  const before = await view()
  const text = 'Anna misses the last tram and walks home along the harbour. '.repeat(3)
  const typing = page.keyboard.type(text, { delay: 12 })
  const id = await marks(['Harbour'], () => add('Harbour', 0, 640))
  await agent.read('write_text', { id, text: 'Fog over the water' })
  await marks(['Harbour', 'Anna', 'Max'], () => agent.read('do_together', { actions: [
    { action: 'write_text', input: { id: 'anna', text: 'Anna in a yellow coat' } },
    { action: 'move_nodes', input: { nodes: [{ id: 'max', x: 340, y: 420 }] } },
    { action: 'link', input: { from: id, to: 'scene' } },
    { action: 'delete_nodes', input: { ids: ['characters'] } },
  ] }))
  await expect.poll(() => card('Anna').getByLabel('Prompt').inputValue()).toBe('Anna in a yellow coat')
  await shot('1 at work')
  await typing
  expect(await field.inputValue()).toBe(text)
  expect(await field.evaluate((element) => element === document.activeElement)).toBe(true)
  expect(await view()).toBe(before)
  expect(await markOn('Scenario').count()).toBe(0)
  await clickBoard()
  expect(await field.inputValue()).toBe(text)
  // The names go by themselves.
  await expect.poll(() => page.locator('.agent-mark').count()).toBe(0)
})

it('lists what was done and by whom, and leads to the Nodes of an entry', async () => {
  await connect()
  await page.keyboard.press('g')
  await page.keyboard.press('y')
  await expect.poll(entries).toHaveLength(4)
  const [first, second, ...others] = await entries()
  // The user finished typing last, and it is one entry.
  expect([first, second].sort()).toEqual([
    expect.stringMatching(/^Change the text of Anna and 3 more changes\nClaude at home · \d\d:\d\d$/), expect.stringMatching(/^Change the text of Scenario\nYou · \d\d:\d\d$/),
  ])
  expect(others).toEqual([expect.stringMatching(/^Change the text of Harbour\nClaude at home/), expect.stringMatching(/^Add Harbour\nClaude at home/)])

  const before = await view()
  await add('Far away', 4000, 3000)
  await expect.poll(async () => (await entries())[0]).toMatch(/^Add Far away/)
  expect(await view()).toBe(before)
  expect(await isInView('Far away')).toBe(false)
  await panel().getByRole('button', { name: /^Add Far away/ }).click()
  await expect.poll(() => isInView('Far away')).toBe(true)
  await page.locator('.react-flow__node.selected').filter({ has: page.locator('input[value="Far away"]') }).waitFor()
  await shot('2 activity')

  await page.keyboard.press('ControlOrMeta+z')
  await expect.poll(async () => (await entries())[0]).toMatch(/^Add Far away\nClaude at home · \d\d:\d\d\nUndone by you at \d\d:\d\d$/)
  // There is nothing left to show.
  expect(await panel().getByRole('button', { name: /^Add Far away/ }).count()).toBe(0)
  await shot('3 undone')

  await agent.read('create_model_group', { name: 'Clips' })
  await panel().getByRole('button', { name: 'Model groups' }).click()
  await expect.poll(entries).toEqual([expect.stringMatching(/^Create Clips\nClaude at home/)])
  await panel().getByRole('button', { name: 'This project' }).click()
  await expect.poll(entries).toHaveLength(5)
})

it('shows older entries when asked', async () => {
  await connect()
  for (let x = 1; x <= 50; x++) await agent.read('move_nodes', { nodes: [{ id: 'max', x: 340 + x, y: 420 }] })
  await expect.poll(entries).toHaveLength(50)
  await panel().getByRole('button', { name: 'Show older' }).click()
  await expect.poll(entries).toHaveLength(55)
  expect((await entries()).at(-1)).toMatch(/^Add Harbour/)
  expect(await panel().getByRole('button', { name: 'Show older' }).count()).toBe(0)
  await panel().getByTitle('Close').click()
})

it('follows an Agent until the user moves the Board', async () => {
  await connect()
  await page.keyboard.press('f')
  await expect.poll(() => isInView('Max')).toBe(true)
  await card('Max').locator('header').click()
  const selected = () => page.locator('.react-flow__node.selected').getByLabel('Node name').inputValue()
  await agent.read('list_projects')
  await atWork().getByRole('button', { name: 'Follow' }).click()
  await atWork().getByRole('button', { name: 'Following' }).waitFor()
  await marks(['Lighthouse'], () => add('Lighthouse', 5000, -3000))
  await expect.poll(() => isInView('Lighthouse')).toBe(true)
  await shot('4 following')
  expect(await selected()).toBe('Max')

  // Not while the user types in a Node.
  await card('Lighthouse').getByLabel('Text').click()
  await marks(['Pier'], () => add('Pier', -5000, 3000))
  await page.waitForTimeout(400)
  expect(await isInView('Lighthouse')).toBe(true)
  await page.keyboard.press('Escape')
  await add('Boat', -5000, 3400)
  await expect.poll(() => isInView('Boat')).toBe(true)

  await page.locator('.react-flow__pane').hover({ position: { x: 20, y: 500 } })
  await page.mouse.wheel(0, 60)
  await atWork().getByRole('button', { name: 'Follow', exact: true }).waitFor()
  await page.waitForTimeout(300)
  const before = await view()
  await marks(['Whale'], () => add('Whale', 9000, 9000))
  await page.waitForTimeout(400)
  expect(await view()).toBe(before)
})

it('says when an Agent works in another Project, and leads there', async () => {
  await connect()
  const film = (await agent.read<Added>('create_project', { name: 'Harbour film' })).result.id
  await add('Opening', 0, 0, film)
  await atWork().getByText(`${NAME} works in “Harbour film”`).waitFor()
  await shot('5 in another project')
  await atWork().getByRole('button', { name: 'Go there' }).click()
  await card('Opening').waitFor()
  await atWork().getByText(`${NAME} is working`).waitFor()
  await page.locator('.projects .row').filter({ hasText: 'rainy city' }).click()
  await atWork().getByRole('button', { name: 'Go there' }).waitFor()
})

it('names an Agent on a Node for as long as its Run goes on', async () => {
  // Until Agents may ask for a Run, the user starts one and the window hears that it was an Agent.
  await app.evaluate(async ({ BrowserWindow }) => {
    const core = await (globalThis as unknown as { higgsflowCore: Promise<Core> }).higgsflowCore
    const { webContents } = BrowserWindow.getAllWindows()[0]!
    const send = webContents.send.bind(webContents)
    webContents.send = (channel, ...args: unknown[]) => {
      const [change] = args as [{ actor?: unknown } | undefined]
      send(channel, ...(change?.actor ? [{ ...change, actor: { kind: 'agent', name: 'Codex' } }] : args))
    }
    const outcome = await core.run({ kind: 'user' }, 'generate', { id: 'anna', credits: 1000 })
    if (!outcome.ok) throw new Error(outcome.reason)
  })
  await expect.poll(() => markOn('Anna').getAttribute('data-why')).toBe('generating')
  expect(await markOn('Anna').innerText()).toBe('Codex')
  await card('Anna').getByRole('button', { name: /^Generate ·/ }).waitFor({ timeout: 15_000 })
  await expect.poll(() => markOn('Anna').getAttribute('data-why')).toBe('changed')
  await markOn('Anna').waitFor({ state: 'detached', timeout: 15_000 })
})

it('logged no errors', () => expect(errors).toEqual([]))
