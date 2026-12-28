import { once } from 'node:events'
import { createServer } from 'node:net'
import type { ElectronApplication, Page } from 'playwright'
import { beforeAll, expect, it } from 'vitest'
import { enterAt, status } from '../agents/helper'
import { boardShown, newProfile, openApp, screenshot } from './open'

/** Connects Agents like a user, and then reads the Board as one of them. The steps share one window and depend on each other. */
let app: ElectronApplication
let page: Page
let profile: string
const errors: string[] = []

const shot = (name: string) => screenshot(page, `agents ${name}`)

async function launch() {
  ;({ app, page } = await openApp(profile, errors))
  await boardShown(page)
}

beforeAll(async () => {
  ;({ profile } = await newProfile())
  await launch()
}, 60_000)

const agentsDialog = () => page.getByRole('dialog', { name: 'Connect an agent' })
/** The connected Agents as the user reads them. */
const connected = () => agentsDialog().getByRole('listitem').allInnerTexts()
/** Connects an Agent on the open screen. Gives what the user has to paste. */
async function connect(program: string, name: string) {
  await agentsDialog().getByRole('button', { name: program, exact: true }).click()
  await agentsDialog().getByLabel('Name').fill(name)
  await agentsDialog().getByRole('button', { name: 'Connect', exact: true }).click()
  return agentsDialog().locator('pre').first().innerText()
}
const nodeNames = () => page.locator('.react-flow__node').getByLabel('Node name').evaluateAll((fields) => fields.map((field) => (field as HTMLInputElement).value))
/** The address and the secret in what is pasted into Claude Code. */
const entry = (command: string) => {
  const { url, headers } = JSON.parse(/'(.*)'/.exec(command)![1]!) as { url: string; headers: { Authorization: string } }
  return { address: url, secret: headers.Authorization.replace('Bearer ', '') }
}

it('lets the user connect an Agent, which then reads and changes the open Board, and takes its access away again', async () => {
  await page.getByRole('button', { name: 'Connect an agent' }).click()
  await shot('1 connect')
  const command = await connect('Claude Code', 'Claude at home')
  await agentsDialog().getByRole('button', { name: 'Copy' }).click()
  await agentsDialog().getByRole('button', { name: 'Copied' }).waitFor()
  expect(await app.evaluate(() => (globalThis as { copied?: string[] }).copied)).toEqual([command])
  expect(await connected()).toEqual([expect.stringMatching(/Claude at home\s+not used yet/)])
  await shot('2 what to paste')

  const { address, secret } = entry(command)
  const agent = await enterAt(address, secret)
  const shownNames = await nodeNames()
  const { open } = await agent.read<{ open: { name: string } }>('list_projects')
  expect(open.name).toBe(await page.getByLabel('Project name').inputValue())
  const { project, nodes } = await agent.read<{ project: { id: string }; nodes: { name: string; x: number; y: number }[] }>('read_board')
  expect(nodes.map((node) => node.name).sort()).toEqual(shownNames.sort())
  await expect.poll(connected).toEqual([expect.stringMatching(/Claude at home\s+active just now/)])

  // What it does appears at once, and so does what it takes back.
  const id = crypto.randomUUID()
  const { x, y } = nodes.find(({ name }) => name === 'Scenario')! // There is room below it.
  const { step } = await agent.read<{ step: { id: number } }>('do_together', {
    actions: [
      { action: 'add_node', input: { id, projectId: project.id, kind: 'text', name: 'Harbour', x, y: y + 260 } },
      { action: 'write_text', input: { id, text: 'Fog over the water' } },
    ],
  })
  await expect.poll(nodeNames).toEqual(expect.arrayContaining(['Harbour']))
  await shot('3 a Node of an Agent')
  await agent.read('undo', { step: step.id })
  await expect.poll(async () => (await nodeNames()).sort()).toEqual(shownNames)

  // The secret is shown once, and the first Agent does not notice that another one comes and goes.
  await agentsDialog().getByRole('button', { name: 'Done' }).click()
  expect(await page.content()).not.toContain(secret)
  const settings = await connect('Codex', 'Codex')
  expect(settings).toContain('[mcp_servers.higgsflow]')
  await shot('4 Codex')
  await agentsDialog().getByTitle('Remove Codex').click()
  await expect.poll(connected).toHaveLength(1)
  expect(await agentsDialog().locator('pre').count()).toBe(0)
  expect(await status(address, secret)).toBe(200)
  await agentsDialog().getByTitle('Remove Claude at home').click()
  await expect.poll(connected).toEqual([])
  expect(await status(address, secret)).toBe(401)
  await page.keyboard.press('Escape')
  await agentsDialog().waitFor({ state: 'detached' })
}, 30_000)

it('says at the start that Agents cannot connect when their port is taken, and what to do', async () => {
  await page.keyboard.press('ControlOrMeta+k')
  await page.getByRole('option', { name: 'Connect an agent' }).click()
  const { address, secret } = entry(await connect('Claude Code', 'Claude Code'))
  const { port } = new URL(address)
  await app.close()
  const other = createServer().listen(Number(port), '127.0.0.1')
  await once(other, 'listening')
  try {
    await launch()
    await page.getByRole('alert').filter({ hasText: 'No Agent can reach HiggsFlow now.' }).waitFor()
    await page.getByTitle('Dismiss').click()
    await page.getByRole('button', { name: 'Connect an agent' }).click()
    const problem = () => agentsDialog().getByRole('alert').innerText()
    expect(await problem()).toContain(`Port ${port} is used by another program`)
    await shot('5 port taken')
    // It says the same as before, so what the app did has to be counted.
    const inVain = () => app.evaluate(() => (globalThis as { inVain?: number }).inVain)
    await app.evaluate(() => {
      const { Server } = process.getBuiltinModule('node:net')
      const { emit } = Server.prototype
      Server.prototype.emit = function (event: string | symbol, ...about: unknown[]) {
        if (event === 'error') Object.assign(globalThis, { inVain: 1 })
        return Reflect.apply(emit, this, [event, ...about])
      }
    })
    await agentsDialog().getByRole('button', { name: 'Try again' }).click()
    await expect.poll(inVain).toBe(1)
    expect(await problem()).toContain(`Port ${port} is used by another program`)

    await agentsDialog().getByRole('button', { name: 'Use another port' }).click()
    await expect.poll(() => agentsDialog().getByRole('alert').count()).toBe(0)
    const next = entry(await connect('Claude Code', 'Claude Code'))
    expect(next.address).not.toBe(address)
    expect(await connected()).toEqual([expect.stringContaining('Claude Code'), expect.stringContaining('Claude Code 2')])
    // The first one only has to be told the new address.
    expect(await status(next.address, secret)).toBe(200)
    await page.keyboard.press('Escape')
  } finally {
    other.close()
  }
}, 60_000)

it('logged no errors', () => expect(errors).toEqual([]))
