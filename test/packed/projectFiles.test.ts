import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium, type ElectronApplication, type Page } from 'playwright'
import { expect, it } from 'vitest'
import type { Core } from '../../src/core'
import type { HiggsflowApi } from '../../src/preload'
import { boardShown, FROM_SOURCE, newProfile, openApp, packedApp, screenshot, unseenEnv } from '../app/open'
import { copyWithOwnId, openWith } from './finder'

/** Exports the example Project, as somebody else might have done. */
const exportExample = (app: ElectronApplication, path: string) => app.evaluate(async (_, path) => {
  const core = await (globalThis as unknown as { higgsflowCore: Promise<Core> }).higgsflowCore
  const outcome = await core.run({ kind: 'user' }, 'export_project', { id: 'example', path })
  if (!outcome.ok) throw new Error(outcome.reason)
}, path)
const projects = (page: Page) => page.locator('.projects .row').allInnerTexts()
const lastIsOpen = (page: Page) => page.locator('.projects .row').last().and(page.locator('.active')).waitFor()
const EXAMPLE = 'Example: rainy city'

it('imports a Project file that is opened in Finder, also while the app starts and when another copy is open', async () => {
  const { profile } = await newProfile()
  const packed = await copyWithOwnId(packedApp(), profile)
  // Finder gives an app nothing from the user's shell.
  const env = Object.fromEntries(Object.entries(unseenEnv(profile)).filter(([name]) => name.startsWith('HIGGSFLOW_')))
  const file = join(profile, 'From a friend.higgsflow')
  const damaged = join(profile, 'Damaged.higgsflow')
  await writeFile(damaged, 'not a project')

  const open = await openApp(profile, [], { program: { file: join(packed, 'Contents/MacOS/HiggsFlow'), args: [] } })
  await boardShown(open.page)
  await exportExample(open.app, file)
  await openWith(packed, [damaged, file], env)
  await expect.poll(() => projects(open.page)).toEqual([EXAMPLE, EXAMPLE])
  await lastIsOpen(open.page)
  // The same check as for one chosen in the app. That the other file was fine does not hide what is wrong with this one.
  await open.page.getByRole('alert').filter({ hasText: '"Damaged.higgsflow" is damaged or is not a HiggsFlow Project file. Nothing was imported.' }).waitFor()
  await screenshot(open.page, 'packed 1-opened in Finder')
  expect(await open.app.evaluate(() => (globalThis as { timesBroughtForward?: number }).timesBroughtForward)).toBeGreaterThan(0)
  await open.app.close()

  // Started by the Mac and not by Playwright, which cannot give it a file.
  const port = 20_000 + Math.floor(Math.random() * 20_000)
  await openWith(packed, [file], env, [`--remote-debugging-port=${port}`])
  const address = `http://127.0.0.1:${port}`
  await expect.poll(() => fetch(`${address}/json/version`).then(({ ok }) => ok, () => false), { timeout: 30_000 }).toBe(true)
  const browser = await chromium.connectOverCDP(address)
  const started = browser.contexts()[0]!.pages()[0]!
  await expect.poll(() => projects(started), { timeout: 30_000 }).toEqual([EXAMPLE, EXAMPLE, EXAMPLE])
  await lastIsOpen(started)
  const ended = new Promise((resolve) => browser.once('disconnected', resolve))
  await started.evaluate(() => void (window as unknown as { higgsflow: HiggsflowApi }).higgsflow.quit())
  await ended

  // Finder starts the packed app, which finds the other copy open and leaves the file to it.
  const source = await openApp(profile, [], { program: FROM_SOURCE })
  await boardShown(source.page)
  await openWith(packed, [file], env)
  await expect.poll(() => projects(source.page)).toHaveLength(4)
  await source.app.close()
}, 180_000)
