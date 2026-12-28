import { mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { boardShown, FROM_SOURCE, newProfile, openApp, packedApp, PROGRAM, unseenEnv } from '../app/open'

packedApp()

it('opens the data that was there before the app was packed, in the same folder', async () => {
  const errors: string[] = []
  const { profile } = await newProfile()
  // Stands in for the home folder of the user. Apps for the Mac look at the first of these variables, and Node at the second.
  const home = join(profile, 'home')
  const inHome: Record<string, string> = { ...unseenEnv(profile), CFFIXED_USER_HOME: home, HOME: home }
  delete inHome.HIGGSFLOW_USER_DATA
  // Where Electron kept the data when the app was called "higgsflow" and started from its source.
  const until = join(home, 'Library/Application Support/higgsflow')
  await mkdir(until, { recursive: true })
  const before = await openApp(profile, errors, { program: FROM_SOURCE, env: { ...inHome, HIGGSFLOW_USER_DATA: until } })
  await boardShown(before.page)
  await before.page.getByLabel('Project name').fill('From before')
  await before.page.getByLabel('Project name').press('Enter')
  await before.app.close()

  /** How often the error that this test causes was noted in that folder. */
  const noted = async () => (await readFile(join(until, 'HiggsFlow errors.txt'), 'utf8').catch(() => '')).split('RangeError').length - 1
  for (const [index, program] of [PROGRAM, FROM_SOURCE].entries()) {
    const { app, page } = await openApp(profile, errors, { program, env: inHome })
    await boardShown(page)
    expect(await page.getByLabel('Project name').inputValue()).toBe('From before')
    // The letters matter on a disk that tells "HiggsFlow" from "higgsflow".
    expect(await app.evaluate(({ app }) => app.getPath('userData'))).toMatch(/\/home\/Library\/Application Support\/higgsflow$/)
    await app.evaluate(() => void Promise.reject(new RangeError()))
    await expect.poll(noted).toBe(index + 1)
    await app.close()
  }
  expect(errors).toEqual([])
}, 120_000)
