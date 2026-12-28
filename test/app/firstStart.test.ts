import type { ElectronApplication, Page } from 'playwright'
import { beforeAll, expect, it } from 'vitest'
import type { Answer } from '../standIn'
import { noNetworkElsewhere, noWorkspace, signedOutElsewhere } from '../standIn/failures'
import { boardShown, cardOf, generateOn, newProfile, openApp, screenshot, type StandIn } from './open'

/** Starts the app like a new user, with each thing that can be missing. The steps depend on each other. */
let app: ElectronApplication
let page: Page
let profile: string
let cli: StandIn
const errors: string[] = []

const shot = (name: string) => screenshot(page, `first start ${name}`)
const welcome = () => page.getByRole('dialog', { name: 'Welcome to HiggsFlow' })
/** What is still to do, by the names of the steps. The first one is open. */
const steps = () => welcome().getByRole('listitem').getByRole('heading').allInnerTexts()
/** What the Mac tells the window when the user comes back from the browser or the terminal. */
const comeBack = () => page.evaluate(() => window.dispatchEvent(new Event('focus')))
const status = (text: string | RegExp) => page.locator('.status').getByRole('button', { name: text })
const FRESH = /^\d+ models from Higgsfield$/
/** The last step, as long as nobody knows whether there is anything to choose. */
const SEVERAL = 'Choose a workspace, if you have several'

const FOX = { id: '00000000-0000-4000-8000-0000000000a1', name: 'Studio Fox', plan_type: 'team', credits: 10, user_role: 'owner' }
const OWL = { ...FOX, id: '00000000-0000-4000-8000-0000000000a2', name: 'Studio Owl' }
const workspaces = (all: typeof FOX[], chosen: string | null): Answer => ({ json: all.map((each) => ({ ...each, is_selected: each.id === chosen })) })

/** Starts it as on a Mac that never had HiggsFlow. `prepare` says what is there of Higgsfield. */
async function startNew(prepare: () => Promise<void>) {
  await app?.close()
  ;({ profile, cli } = await newProfile())
  await prepare()
  await start()
}
async function start() {
  ;({ app, page } = await openApp(profile, errors))
  await boardShown(page)
}
async function startAgain() {
  await app.close()
  await start()
}

beforeAll(() => startNew(async () => {
  await cli.answer('workspace list', signedOutElsewhere)
  await cli.remove()
}))

it('says what HiggsFlow needs and who does not make it, and how to install the CLI', async () => {
  await welcome().getByText('needs Higgsfield’s CLI, a small program on your Mac, and a subscription at Higgsfield.').waitFor()
  await welcome().getByText('HiggsFlow is not made by Higgsfield.').waitFor()
  await welcome().getByText('Higgsfield’s CLI was not found on this Mac.').waitFor()
  expect(await steps()).toEqual(['Install Higgsfield’s CLI', 'Sign in to Higgsfield', SEVERAL])
  await shot('1 no CLI')
  const command = welcome().getByRole('group', { name: 'With Homebrew' })
  expect(await command.count()).toBe(0)
  await welcome().getByText('With Homebrew or npm').click()
  await command.getByRole('button', { name: 'Copy' }).click()
  await command.getByRole('button', { name: 'Copied' }).waitFor()
  expect(await app.evaluate(() => (globalThis as { copied?: string[] }).copied)).toEqual(['brew install higgsfield-ai/tap/higgsfield'])
})

it('goes on by itself when the CLI is there, wherever the user looked meanwhile', async () => {
  // A click beside it is no decision.
  await page.mouse.click(5, 5)
  await welcome().getByRole('button', { name: 'Installed programs' }).click()
  const programs = page.getByRole('dialog', { name: 'Installed programs' })
  await programs.waitFor()
  await cli.install()
  await programs.getByRole('button', { name: 'Close' }).click()
  await comeBack()
  await expect.poll(steps).toEqual(['Sign in to Higgsfield', SEVERAL])
  await shot('2 signed out')
})

it('leads through signing in and choosing one of several workspaces, and ends when nothing is missing', async () => {
  await cli.answer('auth login', { afterwards: { 'workspace list': workspaces([FOX, OWL], null) } })
  await welcome().getByRole('button', { name: 'Sign in' }).click()
  await expect.poll(steps).toEqual(['Choose a workspace'])
  await shot('3 workspaces')
  await cli.answer('workspace set', { afterwards: { 'workspace list': workspaces([FOX, OWL], OWL.id) } })
  await welcome().getByRole('radio', { name: 'Studio Owl' }).click()
  await welcome().waitFor({ state: 'detached' })
  await page.getByRole('status').getByText('HiggsFlow is connected to Higgsfield.').waitFor()
  await status(FRESH).waitFor()
  expect(await cli.calls('workspace set')).toEqual([['workspace', 'set', OWL.id]])
  await shot('4 connected')
})

it('does not come again when something is wrong later', async () => {
  await cli.answer('workspace list', signedOutElsewhere)
  await startAgain()
  await status('Signed out of Higgsfield').waitFor()
  expect(await welcome().count()).toBe(0)
})

it('does not ask which workspace when there is only one', async () => {
  await startNew(() => cli.answer('workspace list', signedOutElsewhere))
  await expect.poll(steps).toEqual(['Sign in to Higgsfield', SEVERAL])
  await page.evaluate(() => {
    const seen = window as { wasAsked?: boolean }
    new MutationObserver(() => { seen.wasAsked ||= document.querySelector('[role=radiogroup]') !== null }).observe(document, { subtree: true, childList: true })
  })
  await cli.answer('auth login', { afterwards: { 'workspace list': workspaces([FOX], null) } })
  await cli.answer('workspace set', { afterwards: { 'workspace list': workspaces([FOX], FOX.id) } })
  await welcome().getByRole('button', { name: 'Sign in' }).click()
  await welcome().waitFor({ state: 'detached' })
  await status(FRESH).waitFor()
  expect(await page.evaluate(() => (window as { wasAsked?: boolean }).wasAsked ?? false)).toBe(false)
  expect(await cli.calls('workspace set')).toEqual([['workspace', 'set', FOX.id]])
})

it('can be skipped for the example, and is then offered in both menus but not at the next start', async () => {
  // The only workspace, which the app cannot choose by itself.
  await startNew(async () => {
    await cli.answer('workspace list', workspaces([FOX], null))
    await cli.answer('workspace set', noNetworkElsewhere)
  })
  await expect.poll(steps).toEqual(['Choose a workspace'])
  expect(await cli.calls('workspace set')).toHaveLength(1)
  await welcome().getByRole('button', { name: 'Skip and look at the example' }).click()
  await welcome().waitFor({ state: 'detached' })
  expect(await page.locator('.topbar').getByLabel('Project name').inputValue()).toBe('Example: rainy city')
  await cardOf(page, 'Anna').click()

  await startAgain()
  await status('No workspace chosen').waitFor()
  expect(await welcome().count()).toBe(0)
  const place = page.getByRole('dialog', { name: 'Higgsfield', exact: true })
  await page.keyboard.press('ControlOrMeta+k')
  await page.getByRole('dialog', { name: 'Command menu' }).getByRole('combobox').fill('set up')
  await page.keyboard.press('Enter')
  // The same part as at the first start.
  await place.getByRole('heading', { name: 'Choose a workspace' }).waitFor()
  await place.getByRole('radio', { name: 'Studio Fox' }).waitFor()
  await place.getByText('HiggsFlow is not made by Higgsfield.').waitFor()
  await shot('5 later')
  await page.keyboard.press('Escape')
  await place.waitFor({ state: 'detached' })
  await app.evaluate(({ Menu }) => {
    const help = Menu.getApplicationMenu()!.items.find(({ role }) => role === 'help')!
    help.submenu!.items.find(({ label }) => label === 'Set up Higgsfield…')!.click()
  })
  await place.getByRole('heading', { name: 'Choose a workspace' }).waitFor()
})

it('is offered when the user wants to generate, unless the Node itself needs something first', async () => {
  const place = page.getByRole('dialog', { name: 'Higgsfield', exact: true })
  await page.keyboard.press('Escape')
  await place.waitFor({ state: 'detached' })
  await cli.answer('generate cost', noWorkspace)
  const scene = cardOf(page, 'Scene 1')
  await scene.getByRole('button', { name: /^Generate/ }).click()
  await scene.getByRole('alert').getByText('Keep a result in "Max" first.').waitFor()
  expect(await place.count()).toBe(0)

  await cardOf(page, 'Max').getByRole('button', { name: /^Generate/ }).click()
  await place.getByRole('radio', { name: 'Studio Fox' }).waitFor()
  await cardOf(page, 'Max').getByRole('alert').getByText('No workspace chosen.').waitFor()
  await shot('6 at Generate')
  await cli.answer('generate cost', null)
  await cli.answer('workspace set', { afterwards: { 'workspace list': workspaces([FOX], FOX.id) } })
  await place.getByRole('radio', { name: 'Studio Fox' }).click()
  await place.getByText('HiggsFlow is connected to Higgsfield.').waitFor()
  await page.keyboard.press('Escape')
  await generateOn(cardOf(page, 'Max')).click()
  await cardOf(page, 'Max').locator('.result').nth(1).waitFor()
})

it('waits for a connection too, and is over when nothing else was missing', async () => {
  await startNew(() => cli.answer('workspace list', noNetworkElsewhere))
  await expect.poll(steps).toEqual(['No connection to Higgsfield'])
  await cli.answer('workspace list', null)
  await comeBack()
  await welcome().waitFor({ state: 'detached' })
  await status(FRESH).waitFor()
})

it('shows nothing of it to a user who has everything, also when that changes', async () => {
  await startNew(async () => {})
  await status(FRESH).waitFor()
  expect(await welcome().count()).toBe(0)
  await cli.answer('workspace list', signedOutElsewhere)
  await status(FRESH).click()
  await page.getByRole('dialog', { name: 'Higgsfield', exact: true }).getByRole('heading', { name: 'Sign in to Higgsfield' }).waitFor()
  await page.keyboard.press('Escape')
  await status('Signed out of Higgsfield').waitFor()
  expect(await page.getByRole('dialog').count()).toBe(0)
})

it('logged no errors', () => expect(errors).toEqual([]))
