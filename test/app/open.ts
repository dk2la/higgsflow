import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { _electron, type ElectronApplication, type Page } from 'playwright'
import { standIn } from '../standIn'

export type StandIn = Awaited<ReturnType<typeof standIn>>

const programsOf = (profile: string) => join(profile, 'programs')

/**
 * Makes the folder an app needs to run unseen, with nothing of the user's: its data, files and settings go there, and it finds
 * no other programs than those in it. `cli` is all it knows of Higgsfield's CLI.
 */
export async function newProfile(): Promise<{ profile: string; cli: StandIn }> {
  const profile = await mkdtemp(join(tmpdir(), 'higgsflow-test-'))
  return { profile, cli: await standIn(programsOf(profile)) }
}

/** What tells an app to run unseen in this folder. */
export const unseenEnv = (profile: string) => ({
  ...process.env, HIGGSFLOW_USER_DATA: profile, HIGGSFLOW_FILES: join(profile, 'HiggsFlow'), HIGGSFLOW_PROGRAMS: programsOf(profile), HIGGSFLOW_UNSEEN: '1',
}) as Record<string, string>

/** Starts the built app in a folder of `newProfile`. What the page logs as an error is added to `errors`. */
export async function openApp(profile: string, errors: string[]): Promise<{ app: ElectronApplication; page: Page }> {
  const app = await _electron.launch({ args: ['.'], env: unseenEnv(profile) })
  const page = await app.firstWindow()
  page.setDefaultTimeout(4000)
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (message) => message.type() === 'error' && errors.push(message.text()))
  return { app, page }
}

/** Waits until the Board is there and Higgsfield's Models were read. */
export async function boardShown(page: Page): Promise<void> {
  await page.waitForSelector('.react-flow__node', { timeout: 30_000 })
  await page.waitForFunction(() => !document.querySelector('.status')!.textContent!.includes('Reading models'), null, { timeout: 40_000 })
}

/** Saves what the window shows, if the test was started with a folder for that. */
export async function screenshot(page: Page, name: string): Promise<void> {
  if (process.env.HIGGSFLOW_SCREENSHOTS) await page.screenshot({ path: join(process.env.HIGGSFLOW_SCREENSHOTS, `${name}.png`) })
}

/** The Node of this name. */
export const cardOf = (page: Page, name: string) => page.locator('.react-flow__node').filter({ has: page.locator(`input[value="${name}"]`) })
