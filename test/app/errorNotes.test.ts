import { readdir, readFile, rm } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { boardShown, newProfile, openApp, screenshot } from './open'

/** Lets things go wrong in the built app. The steps depend on each other. */
let app: ElectronApplication
let page: Page
let profile: string
const errors: string[] = []

// The computer may be busy, and trying the backups takes seconds then.
vi.setConfig({ testTimeout: 60_000 })
const errorFile = () => join(profile, 'HiggsFlow errors.txt')
const errorNotes = () => readFile(errorFile(), 'utf8')
/** What Finder was asked to show since the start. */
const shownInFinder = () => app.evaluate(() => (globalThis as { shownInFinder?: string[] }).shownInFinder ?? [])

beforeAll(async () => {
  ;({ profile } = await newProfile())
  ;({ app, page } = await openApp(profile, errors))
  await boardShown(page)
}, 90_000)

afterAll(async () => {
  await app?.close()
  if (profile) await rm(profile, { recursive: true, force: true })
}, 30_000)

it('shows the notes in Finder from the command menu, also before anything went wrong', async () => {
  await page.keyboard.press('ControlOrMeta+k')
  await page.getByRole('dialog', { name: 'Command menu' }).getByRole('combobox').fill('error notes')
  await screenshot(page, 'errors 1 command')
  await page.keyboard.press('Enter')
  await expect.poll(shownInFinder).toEqual([errorFile()])
  expect(await errorNotes()).toBe(
    'What went wrong in HiggsFlow, the newest last. HiggsFlow sends this file to nobody.\n'
    + 'It holds no prompts, no names, no secrets and nothing that other programs said.\n',
  )
})

it('notes errors nobody expected, in the window and outside of it, without what they say', async () => {
  await app.evaluate(() => {
    // Electron leaves out its dialog when somebody else listens.
    process.once('uncaughtException', () => {})
    setTimeout(() => { throw new TypeError('Anna misses the tram') })
    void Promise.reject(new RangeError('Anna misses the tram'))
  })
  await page.evaluate(() => {
    setTimeout(() => { throw new SyntaxError('Anna misses the tram') })
    void Promise.reject(new URIError('Anna misses the tram'))
  })
  for (const note of [
    'Something failed that nobody expected\n  TypeError', 'Something failed that nobody waited for\n  RangeError',
    'Something failed in the window\n  SyntaxError', 'Something failed in the window that nobody waited for\n  URIError',
  ]) await expect.poll(errorNotes).toContain(note)
})

it('shows them from the menu of the Mac when the data does not open', async () => {
  await app.close()
  const data = join(profile, 'data')
  await rm(join(data, 'database', 'global'), { recursive: true })
  for (const name of await readdir(join(data, 'backups'))) await rm(join(data, 'backups', name, 'global'), { recursive: true })
  ;({ app, page } = await openApp(profile, errors))
  await page.waitForSelector('[role=alertdialog]', { timeout: 40_000 })
  await app.evaluate(({ Menu }) => {
    const help = Menu.getApplicationMenu()!.items.find(({ role }) => role === 'help')!
    help.submenu!.items.find(({ label }) => label === 'Show error notes in Finder')!.click()
  })
  await expect.poll(shownInFinder).toEqual([errorFile()])
  const notes = await errorNotes()
  expect(notes).toMatch(/· HiggsFlow \d+\.\d+\.\d+, macOS \S+, \w+\nA backup does not open\n {2}madeAt: 2/)
  expect(notes).toMatch(/\nThe data could not be opened\n {2}CannotOpen\n {4}at .*out\/main\//)
  // After everything that went wrong here.
  for (const text of ['Anna', 'tram', 'Example', profile, homedir()]) expect(notes).not.toContain(text)
})
