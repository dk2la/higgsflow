import type { Page } from 'playwright'
import { beforeAll, expect, it } from 'vitest'
import { enterAt } from '../agents/helper'
import { boardShown, cardOf, newProfile, openApp, screenshot } from './open'
import { letAgentIn } from './steps'

/** The user stops an Agent that works, and lets it continue. The steps share one window and depend on each other. */
let page: Page
let profile: string
let app: Awaited<ReturnType<typeof openApp>>['app']
const errors: string[] = []
let claude: Awaited<ReturnType<typeof enterAt>>
let codex: typeof claude
const secrets: Record<string, string> = {}
let address: string

const STOPPED = /^The user stopped you in HiggsFlow, so nothing you ask for is done\./
const shot = (name: string) => screenshot(page, `stopping ${name}`)
/** The strip on the Board that says who works. */
const line = (name: string) => page.getByRole('list', { name: 'Agents at work' }).getByRole('listitem').filter({ hasText: name })
const press = (name: string, button: string) => line(name).getByRole('button', { name: button, exact: true }).click()
const cards = () => page.getByRole('region', { name: 'Approvals' }).getByRole('group')
const dialog = () => page.getByRole('dialog', { name: 'Connect an agent' })
const agents = () => dialog().getByRole('listitem').allInnerTexts()

interface Asked { approval: { id: string } }
async function generate(agent: typeof claude, id: string): Promise<string> {
  const { credits } = await agent.read<{ credits: number }>('read_price', { nodeId: id })
  return (await agent.read<Asked>('generate', { id, credits })).approval.id
}

/** Every step connects anew, because a client ends with its test. */
async function connect() {
  ;[claude, codex] = await Promise.all([enterAt(address, secrets['Claude Code']!), enterAt(address, secrets.Codex!)])
}
async function launch() {
  ;({ app, page } = await openApp(profile, errors))
  await boardShown(page)
}

beforeAll(async () => {
  ;({ profile } = await newProfile())
  await launch()
  for (const name of ['Claude Code', 'Codex']) ({ address, secret: secrets[name] } = await letAgentIn(page, name))
})

it('stops an Agent with one press where the user sees it at work, and leaves the other one alone', async () => {
  await connect()
  const mine = await generate(claude, 'anna')
  const theirs = await generate(codex, 'max')
  await line('Claude Code').getByText('Claude Code asks you').waitFor()
  await expect.poll(() => cards().count()).toBe(2)
  await shot('1 at work')
  const waiting = claude.refused('wait_for_approval', { id: mine })
  await press('Claude Code', 'Stop')

  expect(await waiting).toMatch(STOPPED)
  await line('Claude Code').getByText('Claude Code is stopped').waitFor()
  await expect.poll(() => cards().count()).toBe(1)
  await cards().filter({ hasText: 'Codex wants to generate' }).waitFor()
  await expect.poll(() => cardOf(page, 'Anna').locator('.agent-mark').count()).toBe(0)
  for (const [name, input] of [['read_board', {}], ['rename_node', { id: 'anna', name: 'Hanna' }]] as const) {
    expect(await claude.refused(name, input)).toMatch(STOPPED)
  }
  await codex.read('rename_node', { id: 'max', name: 'Maxim' })
  await cardOf(page, 'Maxim').waitFor()
  expect(await cardOf(page, 'Anna').count()).toBe(1)
  // Asking on and on does not bring it back to those at work.
  expect(await line('Claude Code').count()).toBe(1)
  await line('Claude Code').getByText('Claude Code is stopped').waitFor()
  await shot('2 stopped')
  await cards().getByRole('button', { name: 'Decline' }).click()
  expect(await codex.read('wait_for_approval', { id: theirs })).toMatchObject({ state: 'declined' })
})

it('keeps it stopped after a restart, until the user lets it continue', async () => {
  await app.close()
  await launch()
  address = await page.evaluate(async () => (await window.higgsflow.agentAccess()).address)
  await connect()
  await line('Claude Code').getByText('Claude Code is stopped').waitFor()
  expect(await claude.refused('list_projects')).toMatch(STOPPED)
  await codex.read('list_projects')
  // This text also goes by itself after some seconds. They do not pass until it is gone because of the user.
  await page.clock.install()
  await page.clock.pauseAt(Date.now() + 10_000)
  await press('Claude Code', 'Let it continue')
  const askedToTell = page.getByRole('status').filter({ hasText: 'Tell Claude Code to go on.' })
  await askedToTell.waitFor()
  await line('Claude Code').waitFor({ state: 'detached' })
  await claude.read('rename_node', { id: 'anna', name: 'Hanna' })
  await cardOf(page, 'Hanna').waitFor()
  await line('Claude Code').getByText('Claude Code is working').waitFor()
  await shot('3 goes on')
  // Stopped again right away, that is no longer true.
  await press('Claude Code', 'Stop')
  await askedToTell.waitFor({ state: 'detached' })
  await page.clock.resume()
  await press('Claude Code', 'Let it continue')
  await line('Claude Code').waitFor({ state: 'detached' })
})

it('can be done in the list of Agents and from the command menu as well', async () => {
  await connect()
  await page.getByRole('button', { name: 'Connect an agent' }).click()
  await expect.poll(agents).toEqual([expect.stringContaining('Claude Code'), expect.stringContaining('Codex')])
  await dialog().getByRole('listitem').filter({ hasText: 'Claude Code' }).getByRole('button', { name: 'Stop' }).click()
  await expect.poll(agents).toEqual([expect.stringMatching(/Claude Code\s+stopped\s+Let it continue/), expect.stringMatching(/Codex\s+(active|not used).*\s+Stop/)])
  await shot('4 the list of Agents')
  expect(await claude.refused('list_projects')).toMatch(STOPPED)
  await dialog().getByRole('button', { name: 'Let it continue' }).click()
  await expect.poll(agents).toEqual([expect.stringMatching(/Claude Code\s+(active|not used).*\s+Stop/), expect.stringContaining('Codex')])
  await claude.read('list_projects')
  await page.keyboard.press('Escape')

  await page.keyboard.press('ControlOrMeta+k')
  await page.keyboard.type('stop codex')
  await shot('5 the command menu')
  await page.keyboard.press('Enter')
  await line('Codex').getByText('Codex is stopped').waitFor()
  expect(await codex.refused('list_projects')).toMatch(STOPPED)
})

it('declines what an Agent waits for when the user removes its access', async () => {
  await connect()
  await generate(claude, 'anna')
  await cards().waitFor()
  await page.getByRole('button', { name: 'Connect an agent' }).click()
  await dialog().getByTitle('Remove Claude Code').click()
  await expect.poll(agents).toEqual([expect.stringContaining('Codex')])
  await page.keyboard.press('Escape')
  await expect.poll(() => cards().count()).toBe(0)
  await line('Claude Code').waitFor({ state: 'detached' })
})

it('logged no errors', () => expect(errors).toEqual([]))
