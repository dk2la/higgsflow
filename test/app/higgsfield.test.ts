import type { ElectronApplication, Page } from 'playwright'
import { beforeAll, expect, it } from 'vitest'
import { noNetworkElsewhere, signedOutElsewhere } from '../standIn/failures'
import { boardShown, newProfile, openApp, screenshot, type StandIn } from './open'
import { comeBack, coreOf } from './steps'

/** Puts right, like a user, what can be wrong with Higgsfield. The steps share one window and depend on each other. */
let app: ElectronApplication
let page: Page
let cli: StandIn
const errors: string[] = []

const shot = (name: string) => screenshot(page, `higgsfield ${name}`)
/** Says how things stand, and opens the place where they are put right. */
const status = (text: string | RegExp) => page.locator('.status').getByRole('button', { name: text })
const place = () => page.getByRole('dialog', { name: 'Higgsfield', exact: true })
const FRESH = /^\d+ models from Higgsfield$/
/** One more Node, to see that the Board works. */
async function addText() {
  const before = await page.locator('.react-flow__node').count()
  await page.getByRole('toolbar').getByRole('button', { name: 'Text' }).click()
  await expect.poll(() => page.locator('.react-flow__node').count()).toBe(before + 1)
}
/** Waits until the CLI is there for the nth sign-in. The window says so before: until then, leaving it ends a program that did nothing yet. */
const signInStarted = (nth: number) => expect.poll(() => cli.calls('auth login')).toHaveLength(nth)
const activity = async () => (await coreOf(app)).evaluate(async (core) => (await core.activity()).length)
const workspaces = (chosen: string | null) => ({
  json: [['a1', 'Studio Fox', 'team'], ['a2', null, 'free']].map(([id, name, plan]) => (
    { id: `00000000-0000-4000-8000-0000000000${id}`, name, plan_type: plan, credits: 10, is_selected: id === chosen, user_role: 'owner' }
  )),
})

beforeAll(async () => {
  const made = await newProfile()
  cli = made.cli
  await cli.answer('workspace list', signedOutElsewhere)
  ;({ app, page } = await openApp(made.profile, errors))
  await boardShown(page)
  // How a new user is led through it is in firstStart.test.ts.
  await page.getByRole('dialog', { name: 'Welcome to HiggsFlow' }).getByRole('button', { name: /^Skip/ }).click()
})

it('opens the Board while the user is signed out, and says so', async () => {
  await status('Signed out of Higgsfield').waitFor()
  await addText()
  // What would fail anyway is not asked for.
  expect(await cli.calls('model')).toEqual([])
  await shot('1-signed-out')
})

it('signs in through the browser, which the user can also leave', async () => {
  const before = await activity()
  await status('Signed out of Higgsfield').click()
  await place().getByText('HiggsFlow never sees your password').waitFor()
  await shot('2-sign-in')
  await cli.answer('auth login', { hangs: true })
  await place().getByRole('button', { name: 'Sign in' }).click()
  await place().getByText('Finish signing in in your browser').waitFor()
  await shot('3-in-the-browser')
  await signInStarted(1)
  await place().getByRole('button', { name: 'Cancel' }).click()
  await place().getByRole('button', { name: 'Sign in' }).waitFor()
  expect(await place().getByRole('alert').count()).toBe(0)
  await expect.poll(() => cli.running('auth login')).toBe(0)

  await cli.answer('auth login', { exit: 3, stderr: 'Error: Authorization failed: invalid state.\n' })
  await place().getByRole('button', { name: 'Sign in' }).click()
  await place().getByRole('alert').filter({ hasText: 'Authorization failed: invalid state.' }).waitFor()

  await cli.answer('auth login', { stdout: 'Successfully authenticated.\n', afterwards: { 'workspace list': workspaces(null) } })
  await place().getByRole('button', { name: 'Sign in' }).click()
  // The next thing to put right takes its place.
  await place().getByRole('radiogroup', { name: 'Workspace' }).waitFor()
  expect(await place().getByRole('button', { name: 'Sign in' }).count()).toBe(0)
  expect(await place().getByRole('alert').count()).toBe(0)
  expect(await cli.calls('auth')).toEqual(Array(3).fill(['auth', 'login']))
  expect(await activity()).toBe(before)
})

it('has the user choose a workspace, and says that it also applies in the terminal', async () => {
  const before = await activity()
  await status('No workspace chosen').waitFor()
  const radio = (name: string) => place().getByRole('radio', { name })
  expect(await place().getByRole('radio').allInnerTexts()).toEqual([expect.stringMatching(/^Studio Fox team\s+10 credits left$/), expect.stringMatching(/^Workspace without a name free\s+10 credits left$/)])
  expect(await place().getByRole('radio', { checked: true }).count()).toBe(0)
  await place().getByText('also applies when you use it in the terminal').waitFor()
  await shot('4-workspaces')

  await cli.answer('workspace set', { exit: 3, stderr: 'Error: request failed (no response received)\n' })
  await radio('Studio Fox').click()
  await place().getByRole('alert').filter({ hasText: 'request failed' }).waitFor()
  await cli.answer('workspace set', { afterwards: { 'workspace list': workspaces('a1') } })
  await radio('Studio Fox').click()
  await expect.poll(() => radio('Studio Fox').getAttribute('aria-checked')).toBe('true')
  expect(await place().getByRole('alert').count()).toBe(0)
  await status(FRESH).waitFor({ timeout: 10_000 })
  await shot('5-connected')

  // Another one can be chosen at any time.
  await cli.answer('workspace set', { afterwards: { 'workspace list': workspaces('a2') } })
  await radio('Workspace without a name').click()
  await expect.poll(() => radio('Workspace without a name').getAttribute('aria-checked')).toBe('true')
  expect((await cli.calls('workspace set')).map((args) => args[2]!.slice(-2))).toEqual(['a1', 'a1', 'a2'])
  expect(await activity()).toBe(before)
  await page.keyboard.press('Escape')
})

it('says how to install the CLI, goes on working without it, and notices when it is there', async () => {
  await cli.remove()
  // Also what is asked for in the menu shows how things stand now.
  await page.keyboard.press('ControlOrMeta+k')
  await page.getByRole('dialog', { name: 'Command menu' }).getByRole('combobox').fill('workspace')
  await page.keyboard.press('Enter')
  await status('Higgsfield’s CLI is missing').waitFor()
  await place().getByText('Higgsfield’s CLI was not found on this Mac.').waitFor()
  await place().getByText('higgsfield-ai/cli/main/install.sh | sh').waitFor()
  await place().getByText('With Homebrew or npm').click()
  await place().getByText('brew install higgsfield-ai/tap/higgsfield').waitFor()
  await shot('6-no-cli')
  // It says "Looking…" for a moment only, so the page itself has to notice.
  await page.evaluate(() => {
    new MutationObserver(() => { if (document.body.textContent.includes('Looking…')) Object.assign(window, { looked: true }) })
      .observe(document.body, { subtree: true, childList: true, characterData: true })
  })
  await place().getByRole('button', { name: 'Look again' }).click()
  await expect.poll(() => page.evaluate(() => 'looked' in window)).toBe(true)
  await place().getByRole('button', { name: 'Look again' }).waitFor()
  await page.keyboard.press('Escape')
  await addText()
  await cli.install()
  await comeBack(page)
  await status(FRESH).waitFor()
})

it('says when there is no connection, until it is back', async () => {
  await cli.answer('workspace list', noNetworkElsewhere)
  await status(FRESH).click()
  await status('No connection to Higgsfield').waitFor()
  await place().getByText('tries again by itself').waitFor()
  await shot('7-no-connection')
  await cli.answer('workspace list', null)
  // Without anybody doing anything.
  await status(FRESH).waitFor({ timeout: 20_000 })
  await place().getByText('HiggsFlow is connected to Higgsfield.').waitFor()
})

it("shows Higgsfield's own words where it does not know the problem", async () => {
  await cli.answer('workspace list', { exit: 3, stderr: 'Error: Higgsfield API error (HTTP 503). Back at noon.\n' })
  await page.keyboard.press('Escape')
  await status(FRESH).click()
  await status('Higgsfield reports a problem').waitFor()
  await place().getByText('Higgsfield API error (HTTP 503). Back at noon.').waitFor()
  await cli.answer('workspace list', null)
  await place().getByRole('button', { name: 'Try again' }).click()
  await status(FRESH).waitFor()
})

it('warns of a version of the CLI that was not tested, and works with it', async () => {
  await cli.answer('version', { stdout: 'higgsfield 9.0.0 (0000000) built 2030-01-01T00:00:00Z\n' })
  await page.keyboard.press('Escape')
  await status(FRESH).click()
  await status('Untested version of Higgsfield’s CLI').waitFor()
  await place().getByText('HiggsFlow was not tested with version 9.0.0 of Higgsfield’s CLI').waitFor()
  expect(await place().getByRole('radio', { checked: true }).count()).toBe(1)
  await shot('8-untested')
  await cli.answer('version', { stdout: 'higgsfield 1.0.0 (0000000) built 2025-01-01T00:00:00Z\n' })
  await comeBack(page)
  await place().getByText('brew upgrade higgsfield').waitFor()
  await cli.answer('version', null)
  await comeBack(page)
  await status(FRESH).waitFor()
  expect(await place().getByText('not tested').count()).toBe(0)
})

it('does not leave the sign-in waiting when the app is closed', async () => {
  await cli.answer('workspace list', signedOutElsewhere)
  await cli.answer('auth login', { hangs: true })
  await place().getByRole('button', { name: 'Close' }).click()
  await status(FRESH).click()
  await place().getByRole('button', { name: 'Sign in' }).click()
  await signInStarted(4)
  expect(await cli.running('auth login')).toBe(1)
  await app.close()
  await expect.poll(() => cli.running('auth login')).toBe(0)
})

it('logged no errors', () => expect(errors).toEqual([]))
