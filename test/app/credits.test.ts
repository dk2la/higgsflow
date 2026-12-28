import type { Page } from 'playwright'
import { beforeAll, expect, it } from 'vitest'
import { noNetwork, noNetworkElsewhere, outOfRange } from '../standIn/failures'
import { boardShown, cardOf, newProfile, openApp, screenshot, type StandIn } from './open'

/** Sees what generating takes and what is left. The steps share one window and depend on each other. */
let page: Page
let cli: StandIn
const errors: string[] = []

const shot = (name: string) => screenshot(page, `credits ${name}`)
const card = (name: string) => cardOf(page, name)
/** The button to generate, when it says this. */
const button = (name: string, takes: string) => card(name).getByRole('button', { name: `Generate · ${takes}`, exact: true })
const status = (text: string) => page.locator('.status').getByRole('button', { name: text, exact: true })
const costs = (credits: number) => cli.answer('generate cost', { json: { credits } })
const asked = () => cli.calls('generate cost')
/** Higgsfield's list of workspaces with one that has these Credits. */
const workspace = (credits: number, id = 'a1') => ({
  json: [{ id: `00000000-0000-4000-8000-0000000000${id}`, name: 'Studio Fox', plan_type: 'team', credits, is_selected: true, user_role: 'owner' }],
})
/** Clicks an empty part of the Board, which takes the cursor out of a field. */
const clickBoard = () => page.locator('.react-flow__pane').click({ position: { x: 20, y: 500 } })

beforeAll(async () => {
  const made = await newProfile()
  cli = made.cli
  ;({ page } = await openApp(made.profile, errors))
  await boardShown(page)
})

it('shows what generating takes for all variants, and what is left', async () => {
  await button('Anna', '0.5 credits').waitFor() // two of them
  await button('Max', '0.25 credits').waitFor()
  // Something is still missing on it, but what it takes is known.
  await button('Scene 1', '22.5 credits').waitFor()
  await status('1200 credits left').click()
  await page.getByRole('dialog', { name: 'Higgsfield', exact: true }).getByText('7.5 credits left').waitFor()
  await shot('1-workspaces')
  await page.keyboard.press('Escape')
  expect(await page.locator('.hint').allTextContents()).toEqual(['HiggsFlow cannot generate videos yet.'])
  await shot('2-prices')
})

it('follows the variants, the settings, the Model and the text', async () => {
  const before = (await asked()).length
  await card('Max').getByLabel('variants').selectOption('4')
  await button('Max', '1 credit').waitFor()
  // Four Jobs of the same kind take four times as much, which Higgsfield need not be asked for.
  expect(await asked()).toHaveLength(before)

  await costs(0.75)
  await card('Max').getByLabel('resolution').selectOption('4k')
  await button('Max', '3 credits').waitFor()
  expect((await asked()).at(-1)!.join(' ')).toContain('--resolution 4k')
  await costs(2)
  await card('Max').locator('.picker').click()
  await card('Max').getByRole('combobox', { name: /Search/ }).fill('z image')
  await card('Max').getByText('Z Image', { exact: true }).click()
  await button('Max', '8 credits').waitFor()
  expect((await asked()).at(-1)!.slice(0, 3)).toEqual(['generate', 'cost', 'z_image'])
  await card('Max').getByLabel('variants').selectOption('1')
  await button('Max', '2 credits').waitFor()
})

it('asks after a pause in typing, and does not show an old number meanwhile', async () => {
  const before = (await asked()).length
  await cli.answer('generate cost', { waits: true })
  const text = card('Max').getByLabel('Prompt')
  await text.click()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.type('Max stops at the door')
  await button('Max', '… credits').waitFor()
  await shot('3-asking')
  // The user goes on, whatever becomes of the price.
  await page.keyboard.type(' and waits')
  expect(await text.inputValue()).toBe('Max stops at the door and waits')
  // Only one question at a time, which has to reach the CLI first.
  await expect.poll(async () => (await asked()).length).toBe(before + 1)
  await clickBoard()
  await costs(3)
  await button('Max', '3 credits').waitFor()
  const all = await asked()
  expect(all.at(-1)!.join(' ')).toContain('Max stops at the door and waits')
  // Not for every letter.
  expect(all.length).toBeLessThanOrEqual(before + 3)
})

it('asks the user again when it takes more than the button showed', async () => {
  await costs(5)
  await button('Max', '3 credits').click()
  await expect.poll(() => card('Max').getByRole('alert').allTextContents()).toEqual(['"Max" takes 5 credits now, not 3. Nothing was sent.'])
  await button('Max', '5 credits').waitFor()
  expect(await card('Max').locator('.result').count()).toBe(1)
  await shot('4-more-than-shown')
  // What is left is another number after a Run.
  await cli.answer('workspace list', workspace(1195))
  await button('Max', '5 credits').click()
  await card('Max').locator('.result').nth(1).waitFor()
  expect(await card('Max').getByRole('alert').count()).toBe(0)
  await status('1195 credits left').waitFor()
})

it('says before anything is sent that too few Credits are left', async () => {
  await cli.answer('workspace list', workspace(4.8059))
  await status('1195 credits left').click()
  await status('4.8 credits left').waitFor()
  await page.keyboard.press('Escape')
  await card('Max').getByText('Not enough credits: you have 4.8 credits left.').waitFor()
  await shot('5-too-few')
  await button('Max', '5 credits').click()
  await expect.poll(() => card('Max').getByRole('alert').allTextContents()).toEqual([
    '"Max" takes 5 credits, but you have only 4.8 credits left for it. Nothing was sent.',
  ])
  expect(await card('Max').locator('.result').count()).toBe(2)
})

it('says why the Credits are not known, and asks again by itself when that is over', async () => {
  await cli.answer('generate cost', noNetwork)
  await cli.answer('workspace list', noNetworkElsewhere)
  await card('Max').getByLabel('aspect ratio').selectOption('16:9')
  await button('Max', '? credits').waitFor()
  // Nobody knows what is left either.
  await status('No connection to Higgsfield').waitFor()
  await expect.poll(() => page.locator('.status').getByText('credits left').count()).toBe(0)
  await clickBoard()
  await shot('6-not-known')
  await card('Max').getByRole('button', { name: 'Credits not known: No connection to Higgsfield.' }).click()
  await page.getByRole('dialog', { name: 'Higgsfield', exact: true }).waitFor()
  await page.keyboard.press('Escape')
  await costs(6)
  await cli.answer('workspace list', workspace(900))
  // Nobody does anything.
  await button('Max', '6 credits').waitFor({ timeout: 40_000 })
  await status('900 credits left').waitFor()

  // Some reasons are in the Node, and in the words of Higgsfield.
  await cli.answer('generate cost', outOfRange)
  await card('Max').getByLabel('aspect ratio').selectOption('4:3')
  await card('Max').getByText('Credits not known: duration: Input should be less than or equal to 15').waitFor()
})

it('asks anew when another workspace pays, and shows what is free there', async () => {
  await costs(0)
  await cli.answer('workspace list', workspace(20, 'a2'))
  await status('900 credits left').click()
  await status('20 credits left').waitFor()
  await page.keyboard.press('Escape')
  await button('Max', 'free').waitFor()
  await button('Scene 1', 'free').waitFor()
  await shot('7-free')
})

it('sent only what the user generated, and uploaded nothing', async () => {
  const commands = new Set((await cli.calls()).map((args) => args.slice(0, args[0] === 'version' ? 1 : 2).join(' ')))
  expect([...commands].toSorted()).toEqual([
    'generate cost', 'generate create', 'generate get', 'model get', 'model list', 'version', 'voices list', 'workspace list',
  ])
  expect(await cli.calls('generate create')).toHaveLength(1)
  // Not even the ids that Results have in the app.
  const files = (await asked()).flatMap((args) => args.filter((_, at) => args[at - 1] === '--image_references'))
  expect(new Set(files)).toEqual(new Set(['00000000-0000-4000-8000-000000000000']))
})

it('logged no errors', () => expect(errors).toEqual([]))
