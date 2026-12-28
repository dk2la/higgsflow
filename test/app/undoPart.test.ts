import type { Page } from 'playwright'
import { beforeAll, expect, it } from 'vitest'
import { enterAt } from '../agents/helper'
import { boardShown, cardOf, newProfile, openApp, screenshot } from './open'

/** The user undoes parts of what a real MCP client did. The steps share one window, which is never shown, and depend on each other. */
let page: Page
const errors: string[] = []
let agent: Awaited<ReturnType<typeof enterAt>>
let access: { address: string; secret: string }

const NAME = 'Claude at home'
const shot = (name: string) => screenshot(page, `undo a part ${name}`)
const card = (name: string) => cardOf(page, name)
const prompt = (name: string, label = 'Prompt') => card(name).getByLabel(label).inputValue()
const panel = () => page.getByRole('complementary', { name: 'Activity' })
/** What was done, newest first. */
const lines = () => panel().locator('.entry .what').allInnerTexts()
const dialog = () => page.getByRole('dialog', { name: 'Undo a part' })
/** The entries under a heading of the dialog, each with what stands below it. */
const listed = (title: string) => dialog().getByRole('region', { name: title }).getByRole('listitem').allInnerTexts()
const ask = (line: string) => panel().getByRole('button', { name: `Undo “${line}”…` }).click()
const type = async (name: string, text: string, label = 'Text') => {
  await card(name).getByLabel(label).fill(text)
  await page.locator('.react-flow__pane').click({ position: { x: 20, y: 500 } })
}

/** Every step connects anew, because a client ends with its test. */
const connect = async () => { agent = await enterAt(access.address, access.secret) }

beforeAll(async () => {
  const { profile } = await newProfile()
  ;({ page } = await openApp(profile, errors))
  await boardShown(page)
  await page.getByRole('button', { name: 'Connect an agent' }).click()
  const connecting = page.getByRole('dialog', { name: 'Connect an agent' })
  await connecting.getByRole('button', { name: 'Another program' }).click()
  await connecting.getByLabel('Name').fill(NAME)
  await connecting.getByRole('button', { name: 'Connect', exact: true }).click()
  await connecting.locator('pre').nth(1).waitFor()
  const [address, secret] = await connecting.locator('pre').allInnerTexts()
  access = { address: address!, secret: secret! }
  await page.keyboard.press('Escape')
}, 90_000)

it('undoes one entry although others came later, and takes that back with ⌘Z', async () => {
  await connect()
  const { open } = await agent.read<{ open: { id: string } }>('list_projects')
  const before = await prompt('Anna')
  const { result: { id } } = await agent.read<{ result: { id: string } }>('add_node', { projectId: open.id, kind: 'text', name: 'Harbour', x: 0, y: 640 })
  await agent.read('write_text', { id: 'anna', text: 'Anna in a yellow coat' })
  await agent.read('link', { from: id, to: 'scene' })
  await type('Scenario', 'Fog over the water')
  await page.keyboard.press('g')
  await page.keyboard.press('y')
  await expect.poll(lines).toEqual(['Change the text of Scenario', 'Link Harbour to Scene 1', 'Change the text of Anna', 'Add Harbour'])

  await panel().getByRole('button', { name: /^Change the text of Anna/ }).hover()
  await shot('0 the button')
  await ask('Change the text of Anna')
  await expect.poll(() => listed('Will be undone')).toEqual([expect.stringMatching(/^Change the text of Anna\nDone at \d\d:\d\d$/)])
  expect(await dialog().getByRole('region').count()).toBe(1)
  await shot('1 one entry')
  await dialog().getByRole('button', { name: 'Undo', exact: true }).click()
  await dialog().waitFor({ state: 'detached' })
  await expect.poll(() => prompt('Anna')).toBe(before)
  expect(await prompt('Scenario', 'Text')).toBe('Fog over the water')
  await expect.poll(async () => (await lines())[0]).toBe('Take back "change the text of Anna"')
  expect(await panel().getByRole('button', { name: /^Undo “Change the text of Anna/ }).count()).toBe(0)
  await page.locator('.react-flow__node.selected').filter({ has: page.locator('input[value="Anna"]') }).waitFor()
  await shot('2 undone')

  await page.keyboard.press('ControlOrMeta+z')
  await expect.poll(() => prompt('Anna')).toBe('Anna in a yellow coat')
})

it('says what was built on an entry before anything is undone', async () => {
  await ask('Add Harbour')
  await expect.poll(() => listed('Cannot be undone')).toEqual([`Add Harbour\nLater, ${NAME} linked "Harbour" to "Scene 1".`])
  await shot('3 cannot be undone')
  expect(await dialog().getByRole('button', { name: 'Undo', exact: true }).count()).toBe(0)
  await dialog().getByRole('button', { name: 'Close' }).last().click()
  await card('Harbour').waitFor()
})

it('undoes everything the Agent did from an entry on, and shows it again when something changed meanwhile', async () => {
  await connect()
  await type('Harbour', 'Boats at night')
  await ask('Add Harbour')
  await dialog().getByRole('button', { name: `Everything ${NAME} did from here on` }).click()
  await expect.poll(() => listed('Will be undone')).toHaveLength(2)
  expect(await listed('Cannot be undone')).toEqual(['Add Harbour\nLater, you changed the text of "Harbour".'])
  await shot('4 everything from here on')

  await agent.read('rename_node', { id: 'max', name: 'Maximilian' })
  await card('Maximilian').waitFor()
  await dialog().getByRole('button', { name: 'Undo 2 changes' }).click()
  await dialog().getByRole('alert').getByText('Something changed meanwhile, so nothing was undone.').waitFor()
  expect(await prompt('Anna')).toBe('Anna in a yellow coat')
  expect((await listed('Will be undone')).map((entry) => entry.split('\n')[0])).toEqual(['Rename Max', 'Link Harbour to Scene 1', 'Change the text of Anna'])
  await shot('5 changed meanwhile')

  await dialog().getByRole('button', { name: 'Undo 3 changes' }).click()
  await dialog().waitFor({ state: 'detached' })
  await card('Max').waitFor()
  await expect.poll(() => prompt('Anna')).not.toBe('Anna in a yellow coat')
  expect(await prompt('Harbour', 'Text')).toBe('Boats at night')
  expect(await prompt('Scenario', 'Text')).toBe('Fog over the water')
  await expect.poll(async () => (await lines())[0]).toBe(`Take back 3 changes by ${NAME}`)

  await page.keyboard.press('ControlOrMeta+z')
  await card('Maximilian').waitFor()
  await expect.poll(() => prompt('Anna')).toBe('Anna in a yellow coat')
})

it('logged no errors', () => expect(errors).toEqual([]))
