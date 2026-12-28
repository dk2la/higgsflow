import { once } from 'node:events'
import { rm } from 'node:fs/promises'
import { createServer } from 'node:net'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest'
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

afterEach(async ({ task }) => {
  if (task.result?.state === 'fail') await shot(`failed: ${task.name}`)
})

afterAll(async () => {
  await app?.close()
  if (profile) await rm(profile, { recursive: true, force: true })
}, 30_000)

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
/** The address and the secret in what is pasted into Claude Code. */
const entry = (command: string) => {
  const { url, headers } = JSON.parse(/'(.*)'/.exec(command)![1]!) as { url: string; headers: { Authorization: string } }
  return { address: url, secret: headers.Authorization.replace('Bearer ', '') }
}

it('lets the user connect an Agent, which then reads the open Board, and takes its access away again', async () => {
  await page.getByRole('button', { name: 'Connect an agent' }).click()
  await shot('1 connect')
  const command = await connect('Claude Code', 'Claude at home')
  await agentsDialog().getByRole('button', { name: 'Copy' }).click()
  expect(await app.evaluate(() => (globalThis as { copied?: string[] }).copied)).toEqual([command])
  expect(await connected()).toEqual([expect.stringMatching(/Claude at home\s+not used yet/)])
  await shot('2 what to paste')

  const { address, secret } = entry(command)
  const agent = await enterAt(address, secret)
  const shownNames = await page.locator('.react-flow__node').getByLabel('Node name').evaluateAll((fields) => fields.map((field) => (field as HTMLInputElement).value))
  const { open } = await agent.read<{ open: { name: string } }>('list_projects')
  expect(open.name).toBe(await page.getByLabel('Project name').inputValue())
  const { nodes } = await agent.read<{ nodes: { name: string }[] }>('read_board')
  expect(nodes.map((node) => node.name).sort()).toEqual(shownNames.sort())
  await expect.poll(connected).toEqual([expect.stringMatching(/Claude at home\s+active just now/)])

  // The secret is shown once, and the first Agent does not notice that another one comes and goes.
  await agentsDialog().getByRole('button', { name: 'Done' }).click()
  expect(await page.content()).not.toContain(secret)
  const settings = await connect('Codex', 'Codex')
  expect(settings).toContain('[mcp_servers.higgsflow]')
  await shot('3 Codex')
  await agentsDialog().getByTitle('Remove Codex').click()
  await expect.poll(connected).toHaveLength(1)
  expect(await agentsDialog().locator('pre').count()).toBe(0)
  expect(await status(address, secret)).toBe(200)
  await agentsDialog().getByTitle('Remove Claude at home').click()
  await expect.poll(connected).toEqual([])
  expect(await status(address, secret)).toBe(401)
  await page.keyboard.press('Escape')
  expect(await agentsDialog().count()).toBe(0)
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
    await shot('4 port taken')
    await agentsDialog().getByRole('button', { name: 'Try again' }).click()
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
