import type { ElectronApplication, Page } from 'playwright'
import { beforeAll, beforeEach, expect, it } from 'vitest'
import { enterAt } from '../agents/helper'
import { boardShown, newProfile, openApp, screenshot, type StandIn } from './open'

/** The user lets Agents spend some Credits without asking. The steps share one window and depend on each other. */
let app: ElectronApplication
let page: Page
let cli: StandIn
let agent: Awaited<ReturnType<typeof enterAt>>
let access: { address: string; secret: string }
let anna: string
const errors: string[] = []

const shot = (name: string) => screenshot(page, `budget ${name}`)
const cards = () => page.getByRole('region', { name: 'Approvals' }).getByRole('group')
const dialog = () => page.getByRole('dialog', { name: 'Budget', exact: true })
const status = (text: string) => page.locator('.status').getByRole('button', { name: text, exact: true })
const costs = (credits: number) => cli.answer('generate cost', { json: { credits } })
const field = () => dialog().getByLabel(/gents may spend/)

interface Answer { done: boolean; result: { id: string }; approval: { id: string } }
/** Asks to generate on Anna, and waits for the Result if nobody has to be asked. */
async function generate(credits: number): Promise<Answer> {
  await costs(credits)
  const answer = await agent.read<Answer>('generate', { id: anna, credits })
  if (answer.done) await agent.read('wait_for_run', { id: answer.result.id })
  return answer
}

beforeAll(async () => {
  const made = await newProfile()
  cli = made.cli
  ;({ app, page } = await openApp(made.profile, errors))
  await boardShown(page)
  const answer = await page.evaluate(() => window.higgsflow.connectAgent('Claude Code'))
  if (!answer.ok) throw new Error(answer.reason)
  access = { address: answer.access.address, secret: answer.secret }
})

// Each step has a connection of its own, because one ends with its test.
beforeEach(async () => { agent = await enterAt(access.address, access.secret) })

it('leads from a question of an Agent to the Budget, which the user sets', async () => {
  const { project } = await agent.read<{ project: { id: string } }>('read_board')
  ;({ result: { id: anna } } = await agent.read<Answer>('add_node', { projectId: project.id, kind: 'image', name: 'Rain on Anna', x: 0, y: 900 }))
  await agent.read('write_text', { id: anna, text: 'Anna in the rain' })
  expect(await page.locator('.status').innerText()).not.toMatch(/budget/i)
  expect((await generate(2)).done).toBe(false)
  await cards().getByRole('button', { name: 'Give this project a budget…' }).click()
  await dialog().waitFor()
  expect(await dialog().getByRole('button', { name: 'Set budget' }).isDisabled()).toBe(true)
  await field().fill('2000000')
  await dialog().getByText('A budget can have at most 1,000,000 credits.').waitFor()
  expect(await dialog().getByRole('button', { name: 'Set budget' }).isDisabled()).toBe(true)
  await field().fill('7')
  await shot('1 setting')
  await page.keyboard.press('Enter')
  await status('Budget: 7 credits left').waitFor()
  expect(await dialog().count()).toBe(0)
  // The question is still the user's to answer.
  await cards().getByText('What you approve here does not lower it.').waitFor()
  await shot('2 set')
})

it('lets the Agent generate without asking, and shows what is left', async () => {
  expect((await generate(2)).done).toBe(true)
  await status('Budget: 5 credits left').waitFor()
  await expect.poll(() => cards().count()).toBe(0)
})

it('shows it in the smallest window as well', async () => {
  const resize = (width: number, height: number) => app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0]!.setContentSize(...size), [width, height] as [number, number])
  const [width, height] = await page.evaluate(() => [innerWidth, innerHeight] as const)
  await resize(960, 640)
  await page.waitForFunction(() => innerWidth === 960)
  await shot('smallest window')
  const bar = (await page.locator('.topbar').boundingBox())!
  const button = (await status('Budget: 5 credits left').boundingBox())!
  expect(button.y).toBeGreaterThanOrEqual(bar.y)
  expect(button.y + button.height).toBeLessThanOrEqual(bar.y + bar.height)
  expect(button.x + button.width).toBeLessThanOrEqual(960)
  await resize(width, height)
})

it('asks about a Run that does not fit, which does not lower the Budget', async () => {
  const { approval } = await generate(6)
  await cards().getByText('The budget has only 5 credits left. What you approve here does not lower it.').waitFor()
  await shot('3 does not fit')
  await cards().getByRole('button', { name: 'Approve · 6 credits' }).click()
  const { state, results } = await agent.read<{ state: string; results: { id: string }[] }>('wait_for_approval', { id: approval.id })
  expect(state).toBe('done')
  await agent.read('wait_for_run', { id: results[0]!.id })
  await status('Budget: 5 credits left').waitFor()
})

it('says when it is used up', async () => {
  expect((await generate(5)).done).toBe(true)
  await status('Budget used up').waitFor()
  const { approval } = await generate(1)
  await cards().getByText('The budget is used up. What you approve here does not lower it.').waitFor()
  await cards().getByRole('button', { name: 'Decline' }).click()
  expect(await agent.read('wait_for_approval', { id: approval.id })).toMatchObject({ state: 'declined' })
})

it('changes it and ends it at any time', async () => {
  await status('Budget used up').click()
  await dialog().getByText('Used up.', { exact: true }).waitFor()
  await field().fill('12.5')
  await dialog().getByRole('button', { name: 'Change budget' }).click()
  await status('Budget: 12.5 credits left').click()
  await dialog().getByText('left of 12.5').waitFor()
  await shot('4 changing')
  await dialog().getByRole('button', { name: 'End budget' }).click()
  await page.locator('.status').getByRole('button', { name: /budget/i }).waitFor({ state: 'detached' })
  // It is in the menu of commands, too.
  await page.keyboard.press('ControlOrMeta+k')
  await page.getByRole('option', { name: 'Budget for agents' }).click()
  expect(await field().inputValue()).toBe('')
  await page.keyboard.press('Escape')
  expect((await generate(2)).done).toBe(false)
})

it('logged no errors', () => expect(errors).toEqual([]))
