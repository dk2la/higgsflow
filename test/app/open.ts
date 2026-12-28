import { join } from 'node:path'
import { _electron, type ElectronApplication, type Page } from 'playwright'

/** What an app needs to run unseen, with nothing of the user's: its data, files and settings are inside `profile`. */
export const unseenEnv = (profile: string, more: Record<string, string> = {}) =>
  ({ ...process.env, ...more, HIGGSFLOW_USER_DATA: profile, HIGGSFLOW_FILES: join(profile, 'HiggsFlow'), HIGGSFLOW_UNSEEN: '1' }) as Record<string, string>

/** Starts the built app. What the page logs as an error is added to `errors`. `more` goes into its environment. */
export async function openApp(profile: string, errors: string[], more?: Record<string, string>): Promise<{ app: ElectronApplication; page: Page }> {
  const app = await _electron.launch({ args: ['.'], env: unseenEnv(profile, more) })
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
