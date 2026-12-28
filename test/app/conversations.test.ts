import type { ElectronApplication, Page } from 'playwright'
import { beforeAll, expect, it, vi } from 'vitest'
import { BEGINS, claudeStandIn, ENDS, writes } from '../standIn/claudeCode'
import { boardShown, newProfile, openApp, screenshot } from './open'

/** Comes back to what was said to a stand-in for Claude Code. The steps share one app, which is started several times, and depend on each other. */
let app: ElectronApplication
let page: Page
let profile: string
let claude: Awaited<ReturnType<typeof claudeStandIn>>
const errors: string[] = []

// A step starts several programs, and the computer may be busy.
vi.setConfig({ testTimeout: 60_000 })
const shot = (name: string) => screenshot(page, `conversations ${name}`)
const chat = () => page.getByRole('complementary', { name: 'Chat' })
const field = () => chat().getByLabel('Message')
const mine = () => chat().locator('.mine')
const listed = () => chat().locator('.conversations button')
const hasFocus = () => field().evaluate((element) => element === document.activeElement)
const answered = () => chat().getByRole('status').waitFor({ state: 'detached' })
const press = (name: string) => chat().getByRole('button', { name, exact: true }).click()

/** Two sessions, as the program names them. */
const [FOX, MELODY, LATER] = ['1', '2', '3'].map((end) => `00000000-0000-4000-8000-00000000000${end}`) as [string, string, string]
const answers = (session: string, text: string) => claude.plays({ ...BEGINS, session_id: session }, writes(text), ENDS)
/** With which session the last start went on. */
const wentOnWith = async () => {
  const { args } = (await claude.starts()).at(-1)!
  return args.includes('--resume') ? args[args.indexOf('--resume') + 1] : null
}
async function say(text: string) {
  await field().fill(text)
  await page.keyboard.press('Enter')
  await mine().last().filter({ hasText: text }).waitFor()
}

async function launch() {
  ;({ app, page } = await openApp(profile, errors))
  await boardShown(page)
}
async function restart() {
  await app.close()
  await launch()
  await page.getByRole('button', { name: 'Chat', exact: true }).click()
}

beforeAll(async () => {
  const made = await newProfile()
  profile = made.profile
  claude = await claudeStandIn(made.cli.folder)
  await launch()
}, 90_000)

it('goes on in the same conversation after a restart', async () => {
  await page.getByRole('button', { name: 'Chat', exact: true }).click()
  await chat().getByText('Ask for a change on this board').waitFor()
  await answers(FOX, 'A **red** fox')
  await say('An animal for the rain')
  await chat().getByText('red', { exact: true }).waitFor()
  await answered()

  await restart()
  await chat().getByText('red', { exact: true }).waitFor()
  expect(await mine().allInnerTexts()).toEqual(['An animal for the rain'])
  expect(await chat().getByRole('button', { name: 'Send again' }).count()).toBe(0)
  await answers(FOX, 'With a blue umbrella')
  await say('A bit more')
  await chat().getByText('With a blue umbrella').waitFor()
  await answered()
  expect(await wentOnWith()).toBe(FOX)
})

it('begins a new conversation, and finds the earlier one again', async () => {
  await field().fill('A melody')
  await press('New conversation')
  await chat().getByText('Ask for a change on this board').waitFor()
  await expect.poll(hasFocus).toBe(true)
  expect(await mine().count()).toBe(0)
  // What was written goes along.
  expect(await field().inputValue()).toBe('A melody')
  await claude.plays({ ...BEGINS, session_id: MELODY }, writes('Slow drums'), { waitFor: 'melody' }, ENDS)
  await page.keyboard.press('Enter')
  await chat().getByText('Slow drums').waitFor()
  expect(await wentOnWith()).toBeNull()

  await press('Earlier conversations')
  await expect.poll(() => listed().allInnerTexts()).toEqual([expect.stringMatching(/^A melody\s+Working…$/), expect.stringMatching(/^An animal for the rain\s+\d\d:\d\d$/)])
  await shot('1-earlier')
  // The one goes on while the user is in the other.
  await listed().last().click()
  await expect.poll(() => mine().allInnerTexts()).toEqual(['An animal for the rain', 'A bit more'])
  await expect.poll(hasFocus).toBe(true)
  await answers(FOX, 'And a yellow coat')
  await say('And clothes?')
  await chat().getByText('And a yellow coat').waitFor()
  await answered()
  expect(await wentOnWith()).toBe(FOX)
  await press('Earlier conversations')
  await claude.goOn('melody')
  await expect.poll(() => listed().allInnerTexts()).toEqual([expect.stringMatching(/^An animal/), expect.stringMatching(/^A melody\s+\d\d:\d\d$/)])
  await press('Earlier conversations')
  await field().waitFor()
})

it('does the same from the keyboard', async () => {
  await page.locator('.react-flow__pane').click({ position: { x: 20, y: 500 } })
  await page.keyboard.press('g')
  await page.keyboard.press('n')
  await expect.poll(hasFocus).toBe(true)
  await expect.poll(() => mine().count()).toBe(0)
  await page.keyboard.press('ControlOrMeta+k')
  await page.keyboard.type('earlier conv')
  await page.keyboard.press('Enter')
  await expect.poll(() => listed().count()).toBe(2)
  // Nothing was said in the new one, so it is not kept.
  await listed().first().click()
  await expect.poll(() => mine().count()).toBe(3)
})

it('says when the program no longer remembers what was said, and goes on without it', async () => {
  await claude.forgets(FOX, 'with the result')
  await answers(LATER, 'Which one?')
  await say('Make it older')
  const message = chat().locator('.message').last()
  await message.getByText('Which one?').waitFor()
  await answered()
  await message.getByRole('note').filter({ hasText: 'Claude Code no longer remembers the messages above.' }).waitFor()
  expect(await chat().getByRole('note').count()).toBe(1)
  await shot('2-no-longer-remembered')
  await say('The fox')
  await answered()
  expect(await wentOnWith()).toBe(LATER)
})

it('shows what quitting interrupted, and sends it again only when asked', async () => {
  await claude.plays({ ...BEGINS, session_id: LATER }, writes('Once upon a'), { waitFor: 'never' })
  await say('Tell me its story')
  await chat().getByText('Once upon a').waitFor()
  const starts = (await claude.starts()).length
  await restart()
  await chat().getByText('HiggsFlow was closed before the answer was complete.').waitFor()
  await chat().getByText('Once upon a').waitFor()
  await shot('3-interrupted')
  expect(await claude.starts()).toHaveLength(starts)
  await answers(LATER, 'It lived in the woods.')
  await press('Send again')
  await chat().getByText('It lived in the woods.').waitFor()
  await answered()
  expect(await chat().getByText('Once upon a').count()).toBe(0)
  expect(await wentOnWith()).toBe(LATER)
})

it('keeps the conversations of each Project apart, and deletes them with it', async () => {
  const kept = () => app.evaluate(async () => {
    const { higgsflowCore } = globalThis as unknown as { higgsflowCore: Promise<import('../../src/core').Core> }
    const core = await higgsflowCore
    const { projects } = (await core.snapshot()).rows
    return Promise.all(projects.map(async ({ id }) => (await core.conversations.list(id)).map(({ title }) => title)))
  })
  await page.getByRole('button', { name: 'New project' }).click()
  await chat().getByText('Ask for a change on this board').waitFor()
  await press('Earlier conversations')
  await chat().getByText('Nothing was said in this project yet.').waitFor()
  await press('Earlier conversations')
  await answers(MELODY, 'A song')
  await say('Something else')
  await answered()
  expect((await kept()).toSorted()).toEqual([['An animal for the rain', 'A melody'], ['Something else']])

  await page.getByRole('button', { name: 'Delete project' }).click()
  const question = page.getByRole('dialog', { name: 'Delete project' })
  await question.getByText('What was said in its chat is not in the file').waitFor()
  await shot('4-delete')
  await question.getByRole('button', { name: 'Delete project' }).click()
  await expect.poll(kept).toEqual([['An animal for the rain', 'A melody']])
  // The other Project opens, where the user was in its chat.
  await expect.poll(() => mine().count()).toBeGreaterThan(4)
})

it('logged no errors', () => expect(errors).toEqual([]))
