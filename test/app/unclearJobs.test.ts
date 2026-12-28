import type { ElectronApplication, Page } from 'playwright'
import { beforeAll, expect, it } from 'vitest'
import type { Core } from '../../src/core'
import { listedJob } from '../standIn'
import { noNetwork, signedOutElsewhere } from '../standIn/failures'
import { boardShown, cardOf, generateOn, newProfile, openApp, screenshot, workspace, type StandIn } from './open'

/** Finds out with the user what became of Jobs whose answer got lost. The steps depend on each other. */
let app: ElectronApplication
let page: Page
let profile: string
let cli: StandIn
const errors: string[] = []

const shot = (name: string) => screenshot(page, `unclear ${name}`)
const fox = () => cardOf(page, 'Fox')
const note = (text: string) => fox().locator('.note').filter({ hasText: text })
const dialog = () => page.getByRole('dialog', { name: 'Look on Higgsfield' })
const found = () => dialog().getByRole('listitem')
const button = (name: string) => dialog().getByRole('button', { name })
const sent = async () => (await cli.calls('generate create')).length
const used = () => page.locator('.topbar').innerText()
const ids = [1, 2, 3].map((each) => `00000000-0000-4000-8000-00000000000${each}`)

async function launch() {
  ;({ app, page } = await openApp(profile, errors))
  await boardShown(page)
}

beforeAll(async () => {
  ;({ profile, cli } = await newProfile())
  await cli.answer('workspace list', workspace(500))
  await cli.answer('generate create', noNetwork)
  await launch()
  await app.evaluate(async () => {
    const core = await (globalThis as unknown as { higgsflowCore: Promise<Core> }).higgsflowCore
    const id = crypto.randomUUID()
    const outcome = await core.runTogether({ kind: 'user' }, [
      { action: 'add_node', input: { id, projectId: 'example', kind: 'image', name: 'Fox', x: -420, y: -260 } },
      { action: 'write_text', input: { id, text: 'a red fox in the snow' } },
      { action: 'change_variants', input: { id, variants: 2 } },
    ])
    if (!outcome.ok) throw new Error(outcome.reason)
  })
  await generateOn(fox()).click()
  await note('It is not known whether Higgsfield made 2 of 2 results').waitFor({ timeout: 20_000 })
}, 120_000)

it('says why it could not look, and does not take that for having found nothing', async () => {
  await cli.answer('generate list', signedOutElsewhere)
  await shot('1-on-the-node')
  await fox().getByRole('button', { name: 'Look for them on Higgsfield' }).click()
  await dialog().getByText('HiggsFlow could not look').waitFor()
  await shot('2-could-not-look')
  expect(await dialog().getByRole('button').allTextContents()).toEqual(['', 'Put this right', 'Look again'])
  expect(await dialog().innerText()).not.toMatch(/nothing/i)
  await button('Put this right').click()
  await page.getByRole('dialog', { name: 'Higgsfield', exact: true }).getByTitle('Close').click()
  await note('It is not known').waitFor()
})

it('says that finding nothing is no proof, and looks again', async () => {
  await cli.answer('generate list', { json: [listedJob({ id: ids[2], created_at: new Date().toISOString(), params: { prompt: 'a sleeping owl' } })] })
  await fox().getByRole('button', { name: 'Look for them on Higgsfield' }).click()
  await dialog().getByText('That is no proof that nothing was made').waitFor()
  expect(await found().count()).toBe(0)
  await button('Do not ask again').waitFor()
  await shot('3-nothing-found')
  // They were there all the time, only Higgsfield did not name them yet. The Model is the one it was sent to.
  const [, , model] = (await cli.calls('generate create'))[0]!
  const job = (id: string, more: object) => listedJob({ id, job_type: model, created_at: new Date().toISOString(), params: { prompt: 'a red fox in the snow' }, ...more })
  await cli.answer('generate list', { json: [job(ids[0]!, {}), job(ids[1]!, { status: 'in_progress', result_url: null })] })
  await button('Look again').click()
  await expect.poll(() => found().count()).toBe(2)
  await expect.poll(() => dialog().locator('img').evaluateAll((all) => all.map((each) => (each as HTMLImageElement).naturalWidth > 0))).toEqual([true])
  await shot('4-found')
})

it('brings the Result of the one the user takes, and asks on about the other', async () => {
  const [before, credits] = [await sent(), await used()]
  await found().filter({ hasText: 'Finished' }).getByRole('button', { name: 'This is mine' }).click()
  await expect.poll(() => found().count()).toBe(1)
  await fox().locator('.result img').waitFor({ timeout: 20_000 })
  await note('It is not known whether Higgsfield made 1 of 2 results').waitFor()
  await shot('5-one-taken')
  await button('None of these is mine').click()
  await dialog().waitFor({ state: 'detached' })
  await note('1 of 2 results did not arrive: Not recognised on Higgsfield. You can generate again.').waitFor()
  await shot('6-settled')
  // Nothing was sent for it, and what was sent counts as before.
  expect([await sent(), await used()]).toEqual([before, credits])
  expect(new Set((await cli.calls('generate get')).map((args) => args[2]))).toEqual(new Set([ids[0]]))
}, 90_000)

it('does not ask again after a restart', async () => {
  await app.close()
  await launch()
  await note('Not recognised on Higgsfield.').waitFor()
  expect(await fox().locator('.result').count()).toBe(1)
  expect(await fox().getByRole('button', { name: /on Higgsfield/ }).count()).toBe(0)
  expect(await sent()).toBe(2)
}, 90_000)

it('asks beside the Trash once the Node is gone, and before the Project is deleted', async () => {
  await generateOn(fox()).click()
  await note('It is not known whether Higgsfield made 2 of 2 results').waitFor({ timeout: 20_000 })
  const trash = page.locator('.sidebar').getByRole('button', { name: /^Trash/ })
  const mark = trash.getByTitle('There is a question about something you paid for')
  expect(await mark.count()).toBe(0)
  await app.evaluate(async () => {
    const core = await (globalThis as unknown as { higgsflowCore: Promise<Core> }).higgsflowCore
    const { id } = (await core.snapshot()).rows.nodes.find(({ name }) => name === 'Fox')!
    const outcome = await core.run({ kind: 'user' }, 'delete_nodes', { ids: [id] })
    if (!outcome.ok) throw new Error(outcome.reason)
  })
  await mark.waitFor()
  await trash.click()
  const about = page.getByRole('complementary', { name: 'Trash' }).getByRole('region', { name: 'About Fox' })
  await about.getByText('It is not known whether Higgsfield made 2 of 2 results').waitFor()
  await shot('7-beside-the-trash')
  await page.getByTitle('Delete project').click()
  const deleting = page.getByRole('dialog', { name: 'Delete project' })
  await deleting.getByText('It is not known whether Higgsfield made 2 more results in it').waitFor()
  await shot('8-before-deleting')
  await deleting.getByRole('button', { name: 'Cancel' }).click()
  await about.getByRole('button', { name: 'Look for them on Higgsfield' }).click()
  await dialog().getByText('its result goes to the Trash, because its node is gone').waitFor()
  await shot('9-goes-to-the-trash')
  await button('None of these is mine').click()
  await dialog().waitFor({ state: 'detached' })
  await about.waitFor({ state: 'detached' })
  expect(await mark.count()).toBe(0)
}, 90_000)

it('logged no errors', () => expect(errors).toEqual([]))
