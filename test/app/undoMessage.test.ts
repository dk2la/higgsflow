import type { ElectronApplication, Page } from 'playwright'
import { beforeAll, expect, it } from 'vitest'
import { BEGINS, claudeStandIn, ENDS, writes, type Step } from '../standIn/claudeCode'
import { boardShown, cardOf, newProfile, openApp, screenshot } from './open'

/**
 * The user takes back what the Agent in the chat did for one message. The stand-in for Claude Code really uses the tools. The steps
 * share one app, which is started twice, and depend on each other.
 */
let app: ElectronApplication
let page: Page
let profile: string
let claude: Awaited<ReturnType<typeof claudeStandIn>>
const errors: string[] = []

const shot = (name: string) => screenshot(page, `undo a message ${name}`)
const chat = () => page.getByRole('complementary', { name: 'Chat' })
const field = () => chat().getByLabel('Message')
const last = () => chat().locator('.message').last()
const undoOf = (words: string) => chat().locator('.message').filter({ hasText: words }).getByRole('button', { name: 'Undo changes' })
const answered = () => chat().getByRole('status').waitFor({ state: 'detached' })
const dialog = () => page.getByRole('dialog', { name: 'Undo a message' })
/** The entries under a heading of the dialog, each with what stands below it. */
const listed = (title: string) => dialog().getByRole('region', { name: title }).getByRole('listitem').allInnerTexts()
const prompt = (name: string) => cardOf(page, name).getByLabel('Prompt').inputValue()
/** Undo and redo in the app, not in the field of the chat. */
async function pressOnBoard(keys: string) {
  await page.locator('.react-flow__pane').click({ position: { x: 20, y: 300 } })
  await page.keyboard.press(keys)
}
async function say(text: string, ...steps: Step[]) {
  await claude.plays(BEGINS, ...steps)
  await field().fill(text)
  await page.keyboard.press('Enter')
  await last().locator('.mine').filter({ hasText: text }).waitFor()
}
async function launch() {
  ;({ app, page } = await openApp(profile, errors))
  await boardShown(page)
  await page.getByRole('button', { name: 'Chat', exact: true }).click()
  await field().waitFor()
}

beforeAll(async () => {
  const made = await newProfile()
  profile = made.profile
  claude = await claudeStandIn(made.cli.folder)
  await launch()
})

it('takes back everything from a message with one press, once the Agent is done with it', async () => {
  const before = await prompt('Anna')
  await say(
    'Make her blue', { uses: 'write_text', input: { id: 'anna', text: 'A blue coat' } }, { uses: 'rename_node', input: { id: 'max', name: 'Maximilian' } },
    { waitFor: 'last-word' }, writes('She is blue now.'), ENDS,
  )
  await cardOf(page, 'Maximilian').waitFor()
  await expect.poll(() => prompt('Anna')).toBe('A blue coat')
  expect(await undoOf('Make her blue').count()).toBe(0)
  await claude.goOn('last-word')
  await answered()
  await undoOf('Make her blue').waitFor()
  await shot('1 offered')

  await undoOf('Make her blue').click()
  await cardOf(page, 'Max').waitFor()
  await expect.poll(() => prompt('Anna')).toBe(before)
  await undoOf('Make her blue').waitFor({ state: 'detached' })
  expect(await dialog().count()).toBe(0)
  await shot('2 undone')

  await pressOnBoard('ControlOrMeta+z')
  await cardOf(page, 'Maximilian').waitFor()
  await expect.poll(() => prompt('Anna')).toBe('A blue coat')
  await undoOf('Make her blue').waitFor()
})

it('offers nothing for a message that changed nothing', async () => {
  await say('How are you?', { uses: 'read_node', input: { id: 'anna' } }, writes('Fine.'), ENDS)
  await last().getByText('Fine.').waitFor()
  await answered()
  await undoOf('Make her blue').waitFor()
  expect(await undoOf('How are you?').count()).toBe(0)
})

it('names first what stays, and what is in other Projects, and takes back the rest there too', async () => {
  const [song, idea] = [crypto.randomUUID(), crypto.randomUUID()]
  await say(
    'Work everywhere', { uses: 'create_project', input: { id: song, name: 'Song' } },
    { uses: 'add_node', input: { id: idea, projectId: song, kind: 'text', name: 'Idea', x: 0, y: 0 } },
    { uses: 'rename_node', input: { id: 'max', name: 'Moritz' } }, { uses: 'change_model_group', input: { id: 'videos', name: 'Clips' } },
    { uses: 'read_price', input: { nodeId: 'anna' } }, { uses: 'generate', input: { id: 'anna', credits: '$credits' } },
    { uses: 'wait_for_approval', input: { id: '$approval.id' } }, writes('Done everywhere.'), ENDS,
  )
  await last().getByRole('group').getByRole('button', { name: /^Approve/ }).click()
  await answered()
  await expect.poll(() => cardOf(page, 'Anna').locator('.result').count()).toBe(4)

  await undoOf('Work everywhere').click()
  await expect.poll(() => listed('Cannot be undone')).toEqual([
    'Generate Anna\nIts Credits are spent, and what was generated stays.',
    expect.stringMatching(/^Create Song\nA Project is not removed by undo\. Delete it instead\.\nDone at \d\d:\d\d in “Song”$/),
  ])
  expect(await listed('Will be undone')).toEqual([
    expect.stringMatching(/^Rename .+\nDone at \d\d:\d\d in your model groups$/), expect.stringMatching(/^Rename Maximilian\nDone at \d\d:\d\d$/),
    expect.stringMatching(/^Add Idea\nDone at \d\d:\d\d in “Song”$/),
  ])
  await dialog().getByText('also what was generated, whether you approved it or your budget covered it.').waitFor()
  await shot('3 everywhere')
  await dialog().getByRole('button', { name: 'Undo 3 changes' }).click()
  await dialog().waitFor({ state: 'detached' })
  await cardOf(page, 'Maximilian').waitFor()
  expect(await cardOf(page, 'Anna').locator('.result').count()).toBe(4)
  await undoOf('Work everywhere').waitFor({ state: 'detached' })

  // One step, also for what is not on the open Board.
  await pressOnBoard('ControlOrMeta+z')
  await cardOf(page, 'Moritz').waitFor()
  await undoOf('Work everywhere').click()
  await expect.poll(() => listed('Will be undone')).toHaveLength(3)
  await page.keyboard.press('Escape')
})

it('leaves another Project as it is with ⌘Z when something else was done there since, and says so', async () => {
  await undoOf('Work everywhere').click()
  await dialog().getByRole('button', { name: 'Undo 3 changes' }).click()
  await cardOf(page, 'Maximilian').waitFor()
  const song = await page.evaluate(async () => (await window.higgsflow.snapshot()).rows.projects.find(({ name }) => name === 'Song')!.id)
  await say('A chorus', { uses: 'add_node', input: { projectId: song, kind: 'text', name: 'Chorus', x: 0, y: 0 } }, writes('There it is.'), ENDS)
  await answered()
  await pressOnBoard('ControlOrMeta+z')
  await cardOf(page, 'Moritz').waitFor()
  await page.getByText('This step also reached “Song”. It stays as it is there, because something else was done since.').waitFor()
  await shot('4 stays elsewhere')
})

it('offers it after a restart too, and in a conversation from before', async () => {
  await app.close()
  await launch()
  await undoOf('Make her blue').waitFor()
  await chat().getByRole('button', { name: 'New conversation' }).click()
  await chat().getByText('Ask for a change on this board').waitFor()
  await say('One more', { uses: 'rename_node', input: { id: 'anna', name: 'Hanna' } }, writes('Hanna.'), ENDS)
  await answered()
  await undoOf('One more').click()
  await cardOf(page, 'Anna').waitFor()

  await chat().getByRole('button', { name: 'Earlier conversations' }).click()
  await chat().locator('.conversations button').filter({ hasText: 'Make her blue' }).click()
  await undoOf('Make her blue').click()
  // The name was changed again for a later message, so that stays, and the user is asked.
  await expect.poll(() => listed('Cannot be undone')).toEqual(['Rename Max\nLater, Claude Code (chat) renamed "Moritz".'])
  expect(await listed('Will be undone')).toEqual([expect.stringMatching(/^Change the text of Anna\n/)])
  await shot('5 built on')
  await dialog().getByRole('button', { name: 'Undo', exact: true }).click()
  await dialog().waitFor({ state: 'detached' })
  await expect.poll(() => prompt('Anna')).not.toBe('A blue coat')
  await cardOf(page, 'Moritz').waitFor()
})

it('logged no errors', () => expect(errors).toEqual([]))
