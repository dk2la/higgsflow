import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import electron from 'electron'
import { _electron, type ElectronApplication, type Locator, type Page } from 'playwright'
import { afterAll, afterEach, vi } from 'vitest'
import { standIn } from '../standIn'

// A step takes a second or two, but on a busy computer or one of GitHub's Macs it can take many times that.
vi.setConfig({ hookTimeout: 90_000 })

export type StandIn = Awaited<ReturnType<typeof standIn>>

/** What the test file that uses this made, and what it opened last. Each file has its own. */
const made: string[] = []
let opened: { app: ElectronApplication; page?: Page } | undefined

/** What starts an app, and with which arguments. */
export interface Program { file: string; args: string[] }
/** GitHub's Linux machines have no graphics card. Chromium then draws no 3D at all, unless it is told to do so without one. */
const WITHOUT_CARD = process.platform === 'linux' ? ['--enable-unsafe-swiftshader'] : []
/** The app as it is started from its source. In Node the package is the path of the program, unlike what its types say. */
export const FROM_SOURCE: Program = { file: electron as unknown as string, args: [...WITHOUT_CARD, '.'] }
/** The packed app to walk through, if there is one. It is a folder, whose name ends with `.app`. */
const packed = process.env.HIGGSFLOW_APP && resolve(process.env.HIGGSFLOW_APP)
/** For what only the packed app can do. */
export function packedApp(): string {
  if (!packed) throw new Error('HIGGSFLOW_APP has to name the packed app. "npm run test:packed" packs it first.')
  return packed
}
export const PROGRAM: Program = packed ? { file: join(packed, 'Contents/MacOS/HiggsFlow'), args: [] } : FROM_SOURCE

const programsOf = (profile: string) => join(profile, 'programs')

/**
 * Makes the folder an app needs to run unseen, with nothing of the user's: its data, files and settings go there, and it finds
 * no other programs than those in it. `cli` is all it knows of Higgsfield's CLI.
 */
export async function newProfile(): Promise<{ profile: string; cli: StandIn }> {
  const profile = await mkdtemp(join(tmpdir(), 'higgsflow-test-'))
  made.push(profile)
  return { profile, cli: await standIn(programsOf(profile)) }
}

/** What tells an app to run unseen in this folder. */
export const unseenEnv = (profile: string) => ({
  ...process.env, HIGGSFLOW_USER_DATA: profile, HIGGSFLOW_FILES: join(profile, 'HiggsFlow'), HIGGSFLOW_PROGRAMS: programsOf(profile), HIGGSFLOW_UNSEEN: '1',
}) as Record<string, string>

/** Starts the app in a folder of `newProfile`. What the page logs as an error is added to `errors`. */
export async function openApp(
  profile: string, errors: string[], { program = PROGRAM, env = unseenEnv(profile) } = {},
): Promise<{ app: ElectronApplication; page: Page }> {
  const app = await _electron.launch({ executablePath: program.file, args: program.args, env })
  opened = { app }
  const page = opened.page = await app.firstWindow()
  page.setDefaultTimeout(15_000)
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (message) => message.type() === 'error' && errors.push(message.text()))
  return { app, page }
}

/** Waits until the Board is there and Higgsfield's Models were read. */
export async function boardShown(page: Page): Promise<void> {
  await page.waitForSelector('.react-flow__node', { timeout: 30_000 })
  await page.waitForFunction(() => !document.querySelector('.status')!.textContent!.includes('Reading models'), null, { timeout: 40_000 })
}

/**
 * Waits until the Board has stopped moving, for example after fitting the view. What moves it does so in each frame, and a busy
 * computer draws few of them. So it is still when it stayed where it is for some frames, not only for some time.
 */
export const boardStill = (page: Page): Promise<void> => page.locator('.react-flow__viewport').evaluate((board) => new Promise<void>((resolve) => {
  const place = () => getComputedStyle(board).transform
  let [before, since, frames] = [place(), performance.now(), 0]
  requestAnimationFrame(function look() {
    const now = place()
    if (now !== before) [before, since, frames] = [now, performance.now(), 0]
    if (++frames > 10 && performance.now() - since > 300) resolve()
    else requestAnimationFrame(look)
  })
}))

/** Saves what the window shows, if the test was started with a folder for that. */
export async function screenshot(page: Page, name: string): Promise<void> {
  // CI does not keep files with one of these in their name.
  const file = `${name.replace(/["*/:<>?\\|\r\n]/g, '')}.png`
  if (process.env.HIGGSFLOW_SCREENSHOTS) await page.screenshot({ path: join(process.env.HIGGSFLOW_SCREENSHOTS, file) })
}

/** Saves what the window shows at a failure. There may be no window, and what failed matters more than that. */
const failed = async (name: string) => {
  if (opened?.page && !opened.page.isClosed()) await screenshot(opened.page, `failed ${name}`).catch(console.error)
}

// Vitest calls these for every file that imports this one.
afterEach(async ({ task }) => {
  if (task.result?.state === 'fail') await failed(task.name)
})
// oxlint-disable-next-line no-empty-pattern -- Vitest insists on a pattern here.
afterAll(async ({}, suite) => {
  // Here it only says so if the first steps, which all others need, failed.
  if (suite.result?.state === 'fail') await failed(`before ${suite.name.split('/').at(-1)}`)
  await opened?.app.close()
  // A stand-in that outlived the app may still write something there.
  for (const profile of made) await rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
}, 30_000)

/** The Node of this name. */
export const cardOf = (page: Page, name: string) => page.locator('.react-flow__node').filter({ has: page.locator(`input[value="${name}"]`) })

/** The button to generate on this Node, once it says what that takes. Pressed earlier, nothing is sent. */
export const generateOn = (card: Locator) => card.getByRole('button', { name: /^Generate · [\d.]+ credits?$/ })

/** Higgsfield's list of workspaces with one that has these Credits. */
export const workspace = (credits: number, id = 'a1') => ({
  json: [{ id: `00000000-0000-4000-8000-0000000000${id}`, name: 'Studio Fox', plan_type: 'team', credits, is_selected: true, user_role: 'owner' }],
})
