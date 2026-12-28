import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { readlink, rm, stat } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { expect, it } from 'vitest'
import { boardShown, FROM_SOURCE, newProfile, openApp, packedApp, PROGRAM, unseenEnv, type Program } from '../app/open'

packedApp()

/** Starts another copy in the same folder and waits until it has ended. */
async function startAgain({ file, args }: Program, profile: string): Promise<{ code: number | null; said: string }> {
  const second = spawn(file, args, { env: unseenEnv(profile), stdio: ['ignore', 'ignore', 'pipe'] })
  const stop = setTimeout(() => second.kill('SIGKILL'), 30_000)
  let said = ''
  second.stderr.setEncoding('utf8').on('data', (text: string) => { said += text })
  const [code] = await once(second, 'close')
  clearTimeout(stop)
  return { code, said }
}

it.each([
  { open: 'the packed app', first: PROGRAM, second: FROM_SOURCE },
  { open: 'the app from its source', first: FROM_SOURCE, second: PROGRAM },
])('runs as one copy: with $open open, the other one leaves the data to it', async ({ first, second }) => {
  const { profile } = await newProfile()
  const { app, page } = await openApp(profile, [], { program: first })
  await boardShown(page)
  // Opening the database writes its lock file anew.
  const opened = async () => (await stat(join(profile, 'data/database/postmaster.pid'))).mtimeMs
  const before = await opened()
  expect(await startAgain(second, profile)).toMatchObject({ code: 0 })
  const forward = () => app.evaluate(() => (globalThis as { timesBroughtForward?: number }).timesBroughtForward)
  await expect.poll(forward).toBe(1)

  // The Mac clears its folder for temporary files after some days. The copies then cannot reach each other any more.
  await rm(dirname(await readlink(join(profile, 'SingletonSocket'))), { recursive: true })
  expect(await startAgain(second, profile)).toEqual({ code: 0, said: expect.stringContaining('HiggsFlow is open already') })
  expect(await opened()).toBe(before)
  await app.close()
}, 120_000)
