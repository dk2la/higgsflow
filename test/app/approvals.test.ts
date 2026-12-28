import type { ElectronApplication, Page } from 'playwright'
import { beforeAll, beforeEach, expect, it } from 'vitest'
import { enterAt } from '../agents/helper'
import { signedOut, signedOutElsewhere } from '../standIn/failures'
import { boardShown, cardOf, newProfile, openApp, screenshot, workspace, type StandIn } from './open'

/** An Agent asks for what only the user can decide, while the user works. The steps share one window and depend on each other. */
let app: ElectronApplication
let page: Page
let cli: StandIn
let agent: Awaited<ReturnType<typeof enterAt>>
let access: { address: string; secret: string }
let projectId: string
const errors: string[] = []

const shot = (name: string) => screenshot(page, `approvals ${name}`)
const cards = () => page.getByRole('region', { name: 'Approvals' }).getByRole('group')
const card = (question: string) => cards().filter({ hasText: question })
/** For a moment after a card appears, nothing answers it. */
const canAnswer = () => cards().getByRole('button', { name: 'Decline' }).click({ trial: true })
const focused = () => page.evaluate(() => document.activeElement?.getAttribute('placeholder') ?? document.activeElement?.tagName)

interface Asked { approval: { id: string; credits: number }; next: string }
interface Stands { state: string; why?: string; reason?: string; askedAnew?: string; results?: { id: string }[] }
const waitFor = (id: string, seconds = 20) => agent.read<Stands>('wait_for_approval', { id, seconds })
/** Makes an Image Node beside the others, like an Agent that builds something. */
async function addImage(name: string, x: number): Promise<string> {
  const id = crypto.randomUUID()
  await agent.read('do_together', {
    actions: [
      { action: 'add_node', input: { id, projectId, kind: 'image', name, x, y: 900 } },
      { action: 'write_text', input: { id, text: `${name} in the rain` } },
    ],
  })
  return id
}
/** Asks to generate on these Nodes for what it takes now. */
async function generate(...ids: string[]): Promise<Asked> {
  const prices = await Promise.all(ids.map((nodeId) => agent.read<{ credits: number }>('read_price', { nodeId })))
  return agent.read('do_together', { actions: ids.map((id, at) => ({ action: 'generate', input: { id, credits: prices[at]!.credits } })) })
}

interface Told { title: string; body: string; closed: boolean; click: () => void }
type Test = typeof globalThis & { notifications?: Told[] }
const notifications = () => app.evaluate(() => ((globalThis as Test).notifications ?? []).map(({ title, body, closed }) => ({ title, body, closed })))
const selectedNames = () => page.locator('.react-flow__node.selected input[aria-label="Node name"]').evaluateAll((fields) => fields.map((field) => (field as HTMLInputElement).value))
/** The window is never shown, so the Mac would never say that it is in front. */
const setInFront = (isInFront: boolean) => app.evaluate(({ BrowserWindow }, focus) => {
  for (const window of BrowserWindow.getAllWindows()) window.isFocused = () => focus
}, isInFront)

beforeAll(async () => {
  const made = await newProfile()
  cli = made.cli
  ;({ app, page } = await openApp(made.profile, errors))
  await boardShown(page)
  // Let in as the "Connect an agent" screen does it.
  const answer = await page.evaluate(() => window.higgsflow.connectAgent('Claude Code'))
  if (!answer.ok) throw new Error(answer.reason)
  access = { address: answer.access.address, secret: answer.secret }
})

beforeEach(async () => { agent = await enterAt(access.address, access.secret) })

let anna: string
let max: string

it('asks above the Board while the user types, and takes neither the focus nor a key', async () => {
  await setInFront(true)
  projectId = (await agent.read<{ project: { id: string } }>('read_board')).project.id
  ;[anna, max] = [await addImage('Rain on Anna', 0), await addImage('Rain on Max', 340)]
  await page.keyboard.press('f')
  const text = cardOf(page, 'Scenario').getByPlaceholder('Scenario, style, notes…')
  await text.click()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.type('Fog ')
  const { approval } = await generate(anna, max)
  await card('Claude Code wants to generate 2 results').waitFor()
  await page.keyboard.type('over\n')
  await page.keyboard.press('Enter')
  await page.keyboard.type('the sea ')
  expect(await text.inputValue()).toBe('Fog over\n\nthe sea ')
  expect(await focused()).toBe('Scenario, style, notes…')
  expect(await cards().count()).toBe(1)
  expect(await waitFor(approval.id, 0)).toMatchObject({ state: 'waiting' })

  const shown = await cards().innerText()
  for (const name of ['Rain on Anna', 'Rain on Max']) {
    expect(shown).toContain(name)
    expect(await cardOf(page, name).locator('.agent-mark').innerText()).toBe('Claude Code · asks you')
  }
  expect(await cardOf(page, 'Scenario').locator('.agent-mark').count()).toBe(0)
  expect(await notifications()).toEqual([])
  await canAnswer()
  await shot('1 asked')
})

it('generates once the user approves', async () => {
  const { approval } = await generate(anna, max)
  const sent = async () => (await cli.calls('generate create')).map((args) => args[args.indexOf('--prompt') + 1]).toSorted()
  expect(await sent()).toEqual([])
  await cards().getByRole('button', { name: `Approve · ${approval.credits} credits` }).click()
  const { state, results } = await waitFor(approval.id)
  expect(state).toBe('done')
  await expect.poll(() => cards().count()).toBe(0)
  for (const { id } of results!) await agent.read('wait_for_run', { id })
  for (const name of ['Rain on Anna', 'Rain on Max']) await cardOf(page, name).locator('.result').waitFor()
  // Real Jobs, each sent once.
  expect(await sent()).toEqual(['Rain on Anna in the rain', 'Rain on Max in the rain'])
  // The name stays for a few seconds after the last change.
  await expect.poll(() => page.locator('.agent-mark').count()).toBe(0)
  await shot('2 approved')
})

it('tells the Agent why the user declines, and is answered from the keyboard only where the user went', async () => {
  const { approval } = await generate(anna)
  await card('Claude Code wants to generate 1 result').waitFor()
  const why = cards().getByPlaceholder('If not, why?')
  await why.fill('Too many of Anna')
  await canAnswer()
  await why.focus()
  await shot('3 declining')
  await page.keyboard.press('Enter')
  expect(await waitFor(approval.id)).toMatchObject({ state: 'declined', why: 'Too many of Anna' })
  await expect.poll(() => cards().count()).toBe(0)
  expect(await cardOf(page, 'Rain on Anna').locator('.result').count()).toBe(1)
})

it('asks anew when the user changed what would be generated', async () => {
  const { approval } = await generate(max)
  await cardOf(page, 'Rain on Max').getByPlaceholder('Describe what you want…').fill('Max in the snow')
  // The second click is not an answer to what is asked anew.
  await cards().getByRole('button', { name: /^Approve/ }).dblclick()
  await cards().getByText('What would be generated has changed since you were asked.').waitFor()
  expect(await page.locator('.notice').count()).toBe(0)
  expect(await waitFor(approval.id, 0)).toMatchObject({ state: 'waiting', askedAnew: expect.any(String) })
  await canAnswer()
  await shot('4 asked anew')
  await cards().getByRole('button', { name: 'Decline' }).click()
  expect(await waitFor(approval.id)).toMatchObject({ state: 'declined' })
})

it('follows what Higgsfield takes and what is left, before and after the user approves', async () => {
  const node = cardOf(page, 'Rain on Max')
  const approveFor = (amount: string) => cards().getByRole('button', { name: `Approve · ${amount}`, exact: true })
  const asked = await generate(max)
  await approveFor('0.25 credits').waitFor()
  await cli.answer('generate cost', { json: { credits: 1.5 } })
  await canAnswer()
  await approveFor('0.25 credits').click()
  await cards().getByText('It takes 1.5 credits now, not 0.25.').waitFor()
  // The button of the user names the same.
  await node.getByRole('button', { name: 'Generate · 1.5 credits', exact: true }).waitFor()
  await shot('5 dearer')

  await cli.answer('workspace list', workspace(1))
  await canAnswer()
  await approveFor('1.5 credits').click()
  await page.locator('.notice').getByText('"Rain on Max" takes 1.5 credits, but you have only 1 credit left for it. Nothing was sent.').waitFor()
  await page.locator('.status').getByRole('button', { name: '1 credit left', exact: true }).waitFor()
  // The Agent does not hear how many there are.
  const tooFew = '"Rain on Max" takes 1.5 credits, but the user has fewer left for it. Nothing was sent.'
  expect(await waitFor(asked.approval.id)).toMatchObject({ state: 'refused', reason: tooFew })
  // Asked again, the Agent hears it at once, and the user nothing.
  expect(await agent.refused('generate', { id: max, credits: 1.5 })).toContain(tooFew)
  expect(await cards().count()).toBe(0)
  expect(await node.locator('.result').count()).toBe(1)

  await cli.answer('generate cost', { json: { credits: 0 } })
  const free = await generate(max)
  await canAnswer()
  await approveFor('free').click()
  expect(await waitFor(free.approval.id)).toMatchObject({ state: 'done' })
  await node.locator('.result').nth(1).waitFor()
  expect(await page.locator('.notice').count()).toBe(0)
  for (const command of ['generate cost', 'workspace list']) await cli.answer(command, null)
})

it('leads to what is wrong with Higgsfield when the user approves, and goes on asking until that is put right', async () => {
  const dialog = page.getByRole('dialog', { name: 'Higgsfield', exact: true })
  const before = (await cli.calls('generate create')).length
  const { approval } = await generate(anna)
  await cli.answer('generate cost', signedOut)
  await cli.answer('workspace list', signedOutElsewhere)
  await canAnswer()
  await cards().getByRole('button', { name: 'Approve · 0.25 credits' }).click()
  await dialog.getByRole('button', { name: 'Sign in' }).waitFor()
  await shot('6 signed out')
  // The card says it, so nothing else has to.
  await cards().getByText('It was approved, but nothing was done: Signed out of Higgsfield.').waitFor()
  expect(await page.locator('.notice').count()).toBe(0)
  expect(await waitFor(approval.id, 0)).toMatchObject({ id: approval.id, state: 'waiting' })
  expect(await cli.calls('generate create')).toHaveLength(before)

  await cli.answer('auth login', { afterwards: { 'workspace list': null, 'generate cost': null } })
  await dialog.getByRole('button', { name: 'Sign in' }).click()
  await dialog.getByText('HiggsFlow is connected to Higgsfield.').waitFor()
  await page.keyboard.press('Escape')
  await expect.poll(() => dialog.count()).toBe(0)
  await cards().getByRole('button', { name: 'Approve · 0.25 credits' }).click()
  const { state, results } = await waitFor(approval.id)
  expect(state).toBe('done')
  await agent.read('wait_for_run', { id: results![0]!.id })
  expect(await cli.calls('generate create')).toHaveLength(before + 1)
  await cardOf(page, 'Rain on Anna').locator('.result').nth(1).waitFor()
  await cli.answer('auth login', null)
})

it('has the Mac tell a user who is in another program, and leads from there to the Node', async () => {
  await setInFront(false)
  // Another Project is open.
  await page.getByTitle('New project').click()
  await page.getByText('Start with a text or an image').waitFor()
  const { approval } = await generate(anna)
  await cards().getByText('In “').waitFor()
  await canAnswer()
  await shot('7 for another Project')
  expect(await notifications()).toEqual([{ title: 'Claude Code wants to generate 1 result', body: 'Rain on Anna · 0.25 credits', closed: false }])
  await app.evaluate(() => (globalThis as Test).notifications![0]!.click())
  await expect.poll(selectedNames).toEqual(['Rain on Anna'])
  expect(await app.evaluate(() => (globalThis as { timesBroughtForward?: number }).timesBroughtForward)).toBe(1)
  await cards().getByRole('button', { name: 'Decline' }).click()
  await waitFor(approval.id)
  expect((await notifications()).map(({ closed }) => closed)).toEqual([true])
  await setInFront(true)
})

it.runIf(process.platform === 'darwin')('leads there also when the window was closed meanwhile', async () => {
  // Another Project is the one that opens.
  await page.getByTitle('New project').click()
  await page.getByText('Start with a text or an image').waitFor()
  await page.close()
  await expect.poll(() => app.windows().length).toBe(0)
  const before = (await notifications()).length
  const { approval } = await generate(anna)
  await expect.poll(async () => (await notifications()).length).toBe(before + 1)
  const opens = app.waitForEvent('window')
  await app.evaluate(() => (globalThis as Test).notifications!.at(-1)!.click())
  page = await opens
  await expect.poll(selectedNames).toEqual(['Rain on Anna'])
  await setInFront(true)
  await cards().getByRole('button', { name: 'Decline' }).click()
  await waitFor(approval.id)
})

it('lets the user say why while a Result is shown large', async () => {
  await cardOf(page, 'Rain on Anna').locator('.result .open').first().click()
  await page.getByRole('dialog', { name: 'Rain on Anna' }).waitFor()
  const { approval } = await generate(anna)
  await cards().getByPlaceholder('If not, why?').click()
  await page.keyboard.type('kx more fog')
  expect(await cards().getByPlaceholder('If not, why?').inputValue()).toBe('kx more fog')
  await canAnswer()
  await shot('8 over the large view')
  await page.keyboard.press('Escape')
  expect(await page.getByRole('dialog').count()).toBe(1)
  await cards().getByRole('button', { name: 'Decline' }).click()
  expect(await waitFor(approval.id)).toMatchObject({ state: 'declined', why: 'kx more fog' })
  await page.keyboard.press('Escape')
  await expect.poll(() => page.getByRole('dialog').count()).toBe(0)
})

it('deletes a Project only after the user approves', async () => {
  const asked = await agent.read<Asked>('delete_project', { id: projectId })
  const name = await page.getByLabel('Project name').inputValue()
  await card(`Claude Code wants to delete “${name}”`).waitFor()
  await canAnswer()
  await shot('9 a deletion')
  expect(await page.locator('.react-flow__node').count()).toBeGreaterThan(0)
  await cards().getByRole('button', { name: 'Delete project' }).click()
  await page.getByRole('status').filter({ hasText: `“${name}” is in the Trash of your Mac.` }).waitFor()
  expect(await page.locator('.projects').getByRole('button', { name, exact: true }).count()).toBe(0)
  expect(await waitFor(asked.approval.id)).toMatchObject({ state: 'done' })
  expect(await cards().count()).toBe(0)
})

it('logged no errors', () => expect(errors).toEqual([]))
