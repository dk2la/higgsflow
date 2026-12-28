import { readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import type { Core } from '../../src/core'
import type { AskedAction } from '../../src/core/actions'
import type { HiggsflowApi } from '../../src/preload'
import type { Actor } from '../../src/shared/changes'
import { USER } from '../core/helper'
import { boardStill, cardOf } from './open'

/** Steps that many walks take. */

/** Shows the whole Board, with no Node selected. */
export async function fitBoard(page: Page): Promise<void> {
  await page.locator('.react-flow__pane').click({ position: { x: 5, y: 5 } })
  await page.keyboard.press('f')
  await boardStill(page)
}

/**
 * Makes an empty Project like the user, and gives its id. The one before stays open for a moment, and would take what is typed too
 * early. The name is saved when this ends, because the folder of the files is called after it.
 */
export async function newProject(page: Page, name = 'Untitled project'): Promise<string> {
  await page.getByRole('button', { name: 'New project' }).click()
  await page.getByText('Start with a text or an image').waitFor()
  if (name !== 'Untitled project') {
    await page.getByLabel('Project name').fill(name)
    await page.keyboard.press('Enter')
  }
  // The list shows only what the core has saved.
  await page.locator('.projects .row.active').getByText(name, { exact: true }).waitFor()
  return page.evaluate(async () => (await (window as unknown as { higgsflow: HiggsflowApi }).higgsflow.snapshot()).rows.projects.at(-1)!.id)
}

/** Whether the user sees all of a Node. */
export async function isInView(page: Page, name: string): Promise<boolean> {
  const [box, area] = [await cardOf(page, name).boundingBox(), (await page.locator('.board').boundingBox())!]
  return box !== null && box.x >= area.x && box.y >= area.y && box.x + box.width <= area.x + area.width && box.y + box.height <= area.y + area.height
}

/** Lets an Agent in, as the "Connect an agent" screen does. */
export async function letAgentIn(page: Page, name: string): Promise<{ address: string; secret: string }> {
  const answer = await page.evaluate((name) => (window as unknown as { higgsflow: HiggsflowApi }).higgsflow.connectAgent(name), name)
  if (!answer.ok) throw new Error(answer.reason)
  return { address: answer.access.address, secret: answer.secret }
}

/** Damages the data of an app that is closed, so that it does not open. */
export const damageData = (profile: string): Promise<void> => rm(join(profile, 'data', 'database', 'global'), { recursive: true })
/** The same to all of its backups. */
export async function damageBackups(profile: string): Promise<void> {
  const backups = join(profile, 'data', 'backups')
  for (const name of await readdir(backups)) await rm(join(backups, name, 'global'), { recursive: true })
}

/** The user comes back from another program. */
export const comeBack = (page: Page): Promise<unknown> => page.evaluate(() => window.dispatchEvent(new Event('focus')))

/** Chooses this in the menu Help of the Mac. */
export const chooseUnderHelp = (app: ElectronApplication, name: string): Promise<void> => app.evaluate(({ Menu }, name) => {
  const help = Menu.getApplicationMenu()!.items.find(({ role }) => role === 'help')!
  help.submenu!.items.find(({ label }) => label === name)!.click()
}, name)

/** The core of the running app, to look into it past the window: `(await coreOf(app)).evaluate((core) => core.snapshot())`. */
export const coreOf = (app: ElectronApplication) =>
  app.evaluateHandle(() => (globalThis as unknown as { higgsflowCore: Promise<Core> }).higgsflowCore)

/** Does an Action in the core, past the window, and gives its result. Throws the sentence with which it is refused. */
export async function doInCore<Result = { id: string }>(app: ElectronApplication, action: string, input: unknown, actor: Actor = USER): Promise<Result> {
  const outcome = await (await coreOf(app)).evaluate((core, [actor, action, input]) => core.run(actor, action, input), [actor, action, input] as const)
  if (!outcome.ok) throw new Error(outcome.reason)
  return outcome.result as Result
}

/** Does several Actions of the user in the core as one, past the window. */
export async function doTogether(app: ElectronApplication, asked: AskedAction[]): Promise<void> {
  const outcome = await (await coreOf(app)).evaluate((core, [actor, asked]) => core.runTogether(actor, asked), [USER, asked] as const)
  if (!outcome.ok) throw new Error(outcome.reason)
}

/** Has the window do them, after what it was told before. */
export async function doInWindow(page: Page, asked: AskedAction[]): Promise<void> {
  const outcome = await page.evaluate((asked) => (window as unknown as { higgsflow: HiggsflowApi }).higgsflow.run(asked), asked)
  if (!outcome.ok) throw new Error(outcome.reason)
}

/** From now on sounds and videos play four times slower, also in the next page. So none has ended before a busy computer has looked at it. */
export async function playSlowly(page: Page): Promise<void> {
  const slowly = () => {
    const { play } = HTMLMediaElement.prototype
    HTMLMediaElement.prototype.play = function () {
      this.playbackRate = 0.25
      return play.call(this)
    }
  }
  await page.addInitScript(slowly)
  await page.evaluate(slowly)
}
