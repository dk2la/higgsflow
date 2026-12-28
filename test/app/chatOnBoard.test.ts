import type { Page } from 'playwright'
import { beforeAll, expect, it } from 'vitest'
import { BEGINS, claudeStandIn, ENDS, writes, type Step } from '../standIn/claudeCode'
import { boardShown, boardStill, cardOf, newProfile, openApp, screenshot } from './open'

/**
 * The Agent in the chat works on the Board of the example, while the user watches. The stand-in for Claude Code really uses the tools
 * of HiggsFlow, with what the app gave it. The steps share one window and depend on each other.
 */
let page: Page
let claude: Awaited<ReturnType<typeof claudeStandIn>>
const errors: string[] = []

const shot = (name: string) => screenshot(page, `chat on the board ${name}`)
const chat = () => page.getByRole('complementary', { name: 'Chat' })
const field = () => chat().getByLabel('Message')
const last = () => chat().locator('.message').last()
const answered = () => chat().getByRole('status').waitFor({ state: 'detached' })
const goesAlong = () => chat().getByRole('list', { name: 'Goes along' }).getByRole('listitem')
const doings = () => last().locator('.doings .row')
/** What the Agent asks, once above the Board and once in the chat. */
const above = () => page.getByRole('region', { name: 'Approvals' }).getByRole('group')
const inChat = () => last().getByRole('group')
const QUESTION = 'Claude Code (chat) wants to generate 2 results'

const press = (name: string) => cardOf(page, name).locator('header .dot').click()
const selected = () => page.locator('.react-flow__node.selected').getByLabel('Node name').evaluateAll((fields) => fields.map((each) => (each as HTMLInputElement).value))
const inView = async (name: string) => {
  const [box, area] = [(await cardOf(page, name).boundingBox())!, (await page.locator('.board').boundingBox())!]
  return box.x >= area.x && box.x + box.width <= area.x + area.width && box.y >= area.y && box.y + box.height <= area.y + area.height
}
async function say(text: string, ...steps: Step[]) {
  await claude.plays(BEGINS, ...steps)
  await field().fill(text)
  await page.keyboard.press('Enter')
  await last().locator('.mine').filter({ hasText: text }).waitFor()
}
/** Asks to generate on the Node "Anna" for what it takes, and waits for the user. */
const GENERATES: Step[] = [
  { uses: 'read_price', input: { nodeId: 'anna' } }, { uses: 'generate', input: { id: 'anna', credits: '$credits' } },
  { uses: 'wait_for_approval', input: { id: '$approval.id' } },
]

beforeAll(async () => {
  const { profile, cli } = await newProfile()
  claude = await claudeStandIn(cli.folder)
  ;({ page } = await openApp(profile, errors))
  await boardShown(page)
  await page.getByRole('button', { name: 'Chat', exact: true }).click()
  await field().waitFor()
  await boardStill(page)
})

it('shows which Nodes go along, and one can be taken out', async () => {
  await chat().getByText('The nodes you select go along').waitFor()
  expect(await goesAlong().count()).toBe(0)
  await press('Scenario')
  await page.keyboard.down('ControlOrMeta')
  await press('Max')
  await press('Anna')
  await page.keyboard.up('ControlOrMeta')
  await expect.poll(() => goesAlong().allInnerTexts()).toEqual(['Anna', 'Max', 'Scenario'])
  await field().fill('Call this one Rainy night')
  await shot('1 selected')
  await chat().getByRole('button', { name: 'Take out Max' }).click()
  await chat().getByRole('button', { name: 'Take out Anna' }).click()
  await expect.poll(() => goesAlong().allInnerTexts()).toEqual(['Scenario'])
  expect(await selected()).toEqual(['Scenario'])
})

it('changes the Node the user means, says so in a line that leads to it, and the user can undo it', async () => {
  await say(
    'Call this one Rainy night', { uses: 'read_node', input: { id: 'scenario' } }, { uses: 'rename_node', input: { id: 'scenario', name: 'Rainy night' } },
    { uses: 'read_node', input: { id: 'nowhere' } }, writes('It is called **Rainy night** now.'), ENDS,
  )
  await cardOf(page, 'Rainy night').waitFor()
  await answered()
  expect((await claude.starts())[0]).toMatchObject({
    message: 'Call this one Rainy night',
    data: { project: { name: 'Example: rainy city' }, selectedNodes: [{ id: 'scenario', name: 'Scenario', kind: 'text' }] },
  })
  expect(await doings().allInnerTexts()).toEqual(['Read a node: Rainy night', 'Rename Scenario', 'Read a node\nnot done'])
  expect(await last().getByRole('list', { name: 'Sent with it' }).innerText()).toBe('Scenario')
  await shot('2 renamed')

  // From somewhere else on the Board.
  await press('Anna')
  await page.locator('.react-flow__pane').hover({ position: { x: 20, y: 300 } })
  await page.mouse.wheel(3000, 3000)
  await boardStill(page)
  expect(await inView('Rainy night')).toBe(false)
  await doings().filter({ hasText: 'Rename Scenario' }).click()
  await expect.poll(selected).toEqual(['Rainy night'])
  await expect.poll(() => inView('Rainy night')).toBe(true)
  // The one that was not found leads nowhere.
  expect(await doings().last().isDisabled()).toBe(true)

  await page.keyboard.press('ControlOrMeta+z')
  await cardOf(page, 'Scenario').waitFor()
  await boardStill(page)
})

it('asks in the chat and above the Board before it generates, and either place answers', async () => {
  await say('Generate Anna', ...GENERATES, writes('There she is.'), ENDS)
  await inChat().getByText(QUESTION).waitFor()
  await above().getByText(QUESTION).waitFor()
  // What is written in one place stands in the other.
  await inChat().getByPlaceholder('If not, why?').fill('Too dark')
  await expect.poll(() => above().getByPlaceholder('If not, why?').inputValue()).toBe('Too dark')
  await above().getByRole('button', { name: 'Decline' }).click({ trial: true })
  await shot('3 asked')
  await above().getByRole('button', { name: 'Decline' }).click()
  await answered()
  expect(await inChat().count()).toBe(0)
  expect((await doings().allInnerTexts()).slice(1)).toEqual(['Generate: Anna\nasked you', 'You declined it'])
  expect(await cardOf(page, 'Anna').locator('.result').count()).toBe(2)

  await say('Generate her all the same', ...GENERATES, writes('There she is.'), ENDS)
  await inChat().getByRole('button', { name: /^Approve/ }).click()
  await answered()
  await expect.poll(() => above().count()).toBe(0)
  await expect.poll(() => cardOf(page, 'Anna').locator('.result').count()).toBe(4)
  expect((await doings().allInnerTexts()).at(-1)).toBe('You approved it')
  await shot('4 approved')
})

it('asks for nothing any more once it is stopped', async () => {
  await say('And once more', ...GENERATES, writes('There she is.'), ENDS)
  await inChat().getByText(QUESTION).waitFor()
  const atWork = page.getByRole('list', { name: 'Agents at work' })
  await atWork.getByText('Claude Code (chat) asks you').waitFor()
  await chat().getByRole('button', { name: 'Stop' }).click()
  await last().getByText('You stopped it.').waitFor()
  await expect.poll(async () => [await inChat().count(), await above().count(), await atWork.count()]).toEqual([0, 0, 0])
  expect(await cardOf(page, 'Anna').locator('.result').count()).toBe(4)
  await shot('5 stopped')
})

it('generates without asking within the Budget the user gives it, also in another conversation, and Stop leaves what is left', async () => {
  const [results, status] = [cardOf(page, 'Anna').locator('.result'), page.locator('.status')]
  await say('Another two of her', ...GENERATES, ENDS)
  await inChat().getByRole('button', { name: 'Give this project a budget…' }).click()
  await page.getByRole('dialog', { name: 'Budget', exact: true }).getByLabel(/gents may spend/).fill('1.2')
  await page.keyboard.press('Enter')
  await status.getByText('Budget: 1.2 credits left').waitFor()
  // The user was asked before, so they still answer.
  await inChat().getByText('What you approve here does not lower it.').waitFor()
  await inChat().getByRole('button', { name: 'Decline' }).click()
  await answered()

  const [price, generate] = GENERATES as [Step, Step, Step]
  await say('Now go on', price, generate, writes('There she is.'), ENDS)
  await answered()
  expect((await doings().allInnerTexts()).at(-1)).toBe('Generate: Anna\nwithin the budget')
  await status.getByText('Budget: 0.7 credits left').waitFor()
  await expect.poll(() => results.count()).toBe(6)
  expect([await inChat().count(), await above().count()]).toEqual([0, 0])
  await shot('6 within the budget')

  await chat().getByRole('button', { name: 'New conversation' }).click()
  await say('And from here', price, generate, { hangs: true })
  await status.getByText('Budget: 0.2 credits left').waitFor()
  await chat().getByRole('button', { name: 'Stop' }).click()
  await last().getByText('You stopped it.').waitFor()
  // The Run had begun, so it goes on and still counts.
  await expect.poll(() => results.count()).toBe(8)
  await status.getByText('Budget: 0.2 credits left').waitFor()

  await say('Once more', ...GENERATES, ENDS)
  await inChat().getByText('The budget has only 0.2 credits left. What you approve here does not lower it.').waitFor()
  await page.getByRole('list', { name: 'Agents at work' }).getByRole('button', { name: 'Stop' }).click()
  await last().getByText('You stopped it.').waitFor()
  await expect.poll(async () => [await inChat().count(), await above().count()]).toEqual([0, 0])
  await status.getByText('Budget: 0.2 credits left').waitFor()
  expect(await results.count()).toBe(8)
})

it('says of a message which of its Nodes are gone, also to the Agent', async () => {
  await press('Scenario')
  await say('Is this one good?', { waitFor: 'deleted' }, { exit: 1 })
  await press('Scenario')
  await page.keyboard.press('Backspace')
  await cardOf(page, 'Scenario').waitFor({ state: 'detached' })
  await expect.poll(() => goesAlong().count()).toBe(0)
  await claude.goOn('deleted')
  await answered()
  expect(await last().getByRole('button', { name: 'Scenario' }).isDisabled()).toBe(true)
  await claude.plays(BEGINS, writes('It is gone.'), ENDS)
  await last().getByRole('button', { name: 'Send again' }).click()
  await last().getByText('It is gone.').waitFor()
  await answered()
  expect((await claude.starts()).at(-1)!.data.selectedNodes).toEqual([{ id: 'scenario', name: 'Scenario', deleted: true }])
  await shot('7 deleted')
})

it('logged no errors', () => expect(errors).toEqual([]))
