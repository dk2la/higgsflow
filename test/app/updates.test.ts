import { readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { releasesStandIn, type ReleasesStandIn } from '../standIn/releases'
import { boardShown, cardOf, FROM_SOURCE, generateOn, newProfile, openApp, screenshot, unseenEnv, type StandIn } from './open'

/**
 * Finds newer versions in the built app and gets them, from a stand-in for GitHub. The steps depend on each other. It is always the
 * app from its source, which no version can replace: that the packed one is replaced is tested in `test/packed`.
 */
let app: ElectronApplication
let page: Page
let profile: string
let cli: StandIn
let github: ReleasesStandIn
const errors: string[] = []

const VERSION = /^\d+\.\d+\.\d+$/
const NEWS = `# What is new

- Draws **faster**, see [the notes](https://example.com/notes)
- <img src="https://example.com/spy.png" onerror="alert(1)"><script>alert(2)</script>
- [Not a page](javascript:alert(3)) and ![a picture](https://example.com/picture.png)
`
const dialog = () => page.getByRole('dialog', { name: 'Version and updates' })
const button = (name: string) => dialog().getByRole('button', { name, exact: true })
const status = () => page.locator('.sidebar .update')
const open = (env = {}) => openApp(profile, errors, { program: FROM_SOURCE, env: { ...unseenEnv(profile), HIGGSFLOW_UPDATES: github.address, ...env } })
const asked = () => github.requests.map(({ path }) => path)
/** What the app was asked to do outside of itself since its start. */
const openedLinks = () => app.evaluate(() => (globalThis as { openedLinks?: string[] }).openedLinks ?? [])

async function chooseUnderHelp(name: string): Promise<void> {
  await app.evaluate(({ Menu }, name) => {
    const help = Menu.getApplicationMenu()!.items.find(({ role }) => role === 'help')!
    help.submenu!.items.find(({ label }) => label === name)!.click()
  }, name)
}

beforeAll(async () => {
  github = await releasesStandIn()
  ;({ profile, cli } = await newProfile())
}, 90_000)
afterAll(() => github.close())

it('says nothing without an answer, and shows the version and that it can be looked for', async () => {
  github.answer('/latest', (response) => response.destroy())
  ;({ app, page } = await open())
  await boardShown(page)
  await expect.poll(asked).toEqual(['/latest'])
  await chooseUnderHelp('Version and updates…')
  const version = await app.evaluate(({ app }) => app.getVersion())
  expect(version).toMatch(VERSION)
  await dialog().getByText(`HiggsFlow ${version}`, { exact: true }).waitFor()
  await expect.poll(() => button('Look now').isEnabled()).toBe(true)
  expect(await dialog().getByRole('alert').count()).toBe(0)
  expect(await status().count()).toBe(0)

  // Whoever asks is told.
  await button('Look now').click()
  await dialog().getByRole('alert').getByText('did not get an answer from GitHub').waitFor()
  await screenshot(page, 'updates 1 no answer')
  github.publish(version)
  await button('Look now').click()
  await dialog().getByText('This is the newest version.').waitFor()
  expect(await dialog().getByRole('alert').count()).toBe(0)
  await screenshot(page, 'updates 2 newest')
})

it('tells what is new, as text and with links that open in the browser', async () => {
  github.publish('99.1.0', { news: NEWS })
  await button('Look now').click()
  await dialog().getByRole('heading', { name: 'HiggsFlow 99.1.0 is available' }).waitFor()
  await screenshot(page, 'updates 3 available')
  const news = dialog().locator('.news')
  expect(await news.locator('strong').textContent()).toBe('faster')
  // What could run or load something is only written there.
  expect(await news.locator('img, script, [onerror]').count()).toBe(0)
  expect(await news.textContent()).toContain('<img src="https://example.com/spy.png" onerror="alert(1)">')
  expect(await news.locator('a').evaluateAll((links) => links.map((link) => link.getAttribute('href')))).toEqual(['https://example.com/notes', 'https://example.com/picture.png'])
  await news.getByRole('link', { name: 'the notes' }).click()
  await button('Its page at GitHub').click()
  await expect.poll(openedLinks).toEqual(['https://example.com/notes', `${new URL(github.address).origin}/v99.1.0`])
  await button('Close').click()
  await expect.poll(() => status().textContent()).toBe('Version 99.1.0 is available')
  await screenshot(page, 'updates 4 in the window')
})

it('downloads a version only when the user agrees, and refuses a damaged one', async () => {
  const { archivePath } = github.publish('99.1.0', { news: NEWS })
  expect(asked().filter((path) => path !== '/latest')).toEqual([])
  await status().click()
  let send = (_text: string) => {}
  github.answer(archivePath, (response) => {
    // Chromium holds back the first bytes of what does not say what it is.
    response.setHeader('content-type', 'application/zip').write('HiggsF')
    send = (text) => response.end(text)
  })
  await button('Download and install').click()
  await expect.poll(() => dialog().getByRole('progressbar').getAttribute('aria-valuenow')).toBe('38')
  await screenshot(page, 'updates 5 downloading')
  send('low 99.1.x')
  await dialog().getByRole('alert').getByText('What was downloaded is damaged, so it was not installed.').waitFor()
  await screenshot(page, 'updates 6 damaged')
  // It goes on as it was, and leaves nothing behind.
  expect(await status().textContent()).toBe('Version 99.1.0 is available')
  await expect.poll(() => readdir(profile)).not.toContain('update')

  await button('Download and install').click()
  await expect.poll(() => dialog().getByRole('progressbar').getAttribute('aria-valuenow')).toBe('38')
  await button('Cancel').click()
  await button('Download and install').waitFor()
  expect(await dialog().getByRole('alert').count()).toBe(0)

  github.publish('99.1.0', { news: NEWS })
  await button('Download and install').click()
  await button('Restart now').waitFor()
  expect(await status().textContent()).toBe('Version 99.1.0 is ready')
  await screenshot(page, 'updates 7 ready')
})

it('sends nothing about the user or the Mac, and keeps no cookie', async () => {
  expect(github.requests.length).toBeGreaterThan(5)
  for (const { headers } of github.requests) {
    expect(headers).toEqual({
      host: expect.any(String), connection: 'keep-alive', 'user-agent': 'HiggsFlow', 'accept-language': '*',
      'accept-encoding': expect.any(String), 'sec-fetch-site': 'none', 'sec-fetch-mode': 'no-cors', 'sec-fetch-dest': 'empty',
    })
  }
})

it('restarts when Higgsfield has what is being sent, and not before, and never sends what waited', async () => {
  await button('Close').click()
  // This answer takes until the test says so.
  await cli.answer('generate create', { waits: true })
  await generateOn(cardOf(page, 'Max')).click()
  await expect.poll(() => cli.running('generate create')).toBe(1)
  await status().click()
  await button('Restart now').click()
  await dialog().getByText('HiggsFlow restarts as soon as').waitFor()
  await screenshot(page, 'updates 8 waiting')
  // The user may think otherwise.
  await button('Cancel').click()
  await button('Restart now').click()
  await dialog().getByText('HiggsFlow restarts as soon as').waitFor()

  // The user goes on working meanwhile. What is asked for now waits, and is not sent any more.
  await button('Close').click()
  await generateOn(cardOf(page, 'Anna')).click()
  const jobsOf = async (name: string) => {
    const { rows } = await page.evaluate(() => window.higgsflow.snapshot())
    const node = rows.nodes.find((each) => each.name === name)!
    const run = rows.runs.findLast(({ nodeId }) => nodeId === node.id)
    return rows.jobs.filter(({ runId }) => runId === run?.id).map(({ state }) => state)
  }
  await expect.poll(async () => new Set(await jobsOf('Anna'))).toEqual(new Set(['waiting']))
  expect(await cli.calls('generate create')).toHaveLength(1)

  const ended = new Promise((resolve) => app.process().once('exit', resolve))
  await cli.answer('generate create', null)
  await ended
  expect(await cli.calls('generate create')).toHaveLength(1)
  ;({ app, page } = await open())
  await boardShown(page)
  expect(await jobsOf('Max')).toEqual([expect.stringMatching(/^(accepted|arrived)$/)])
  expect(new Set(await jobsOf('Anna'))).toEqual(new Set(['failed']))
  await cardOf(page, 'Anna').getByText('not sent: HiggsFlow was closed before that. You can generate again.').waitFor()
  await expect.poll(() => jobsOf('Max'), { timeout: 30_000 }).toEqual(['arrived'])
  expect(await cli.calls('generate create')).toHaveLength(1)
  await screenshot(page, 'updates 9 after the restart')
})

it('looks by itself no more when the user switches that off', async () => {
  await chooseUnderHelp('Version and updates…')
  const itself = () => dialog().getByRole('checkbox', { name: 'Look for new versions at start and once a day' })
  await itself().uncheck()
  await app.close()
  const before = asked().length
  ;({ app, page } = await open())
  await boardShown(page)
  await chooseUnderHelp('Version and updates…')
  expect(await itself().isChecked()).toBe(false)
  expect(await status().count()).toBe(0)
  expect(asked()).toHaveLength(before)
  await button('Look now').click()
  await dialog().getByRole('heading', { name: 'HiggsFlow 99.1.0 is available' }).waitFor()
})

it('says that a copy from the source does not update itself, also when the data does not open', async () => {
  await app.close()
  const data = join(profile, 'data')
  await rm(join(data, 'database', 'global'), { recursive: true })
  for (const name of await readdir(join(data, 'backups'))) await rm(join(data, 'backups', name, 'global'), { recursive: true })
  const before = asked().length
  ;({ app, page } = await open({ HIGGSFLOW_UPDATES: '' }))
  await page.waitForSelector('[role=alertdialog]', { timeout: 40_000 })
  await chooseUnderHelp('Version and updates…')
  await dialog().getByText('This copy was made from the source').waitFor()
  await screenshot(page, 'updates 10 from the source')
  expect(await button('Look now').count()).toBe(0)
  expect(asked()).toHaveLength(before)
})
