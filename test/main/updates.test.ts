import { readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it, onTestFinished, vi } from 'vitest'
import { Refusal } from '../../src/core'
import { openUpdates, type Archive, type Installer, type UpdateOptions } from '../../src/main/updates'
import { emptyFolder } from '../core/helper'
import { releasesStandIn } from '../standIn/releases'

/** Stands in for the part of Electron that replaces the app. It keeps what it was given, and takes everything unless told otherwise. */
function testInstaller() {
  const prepared: (Omit<Archive, 'path'> & { content: string })[] = []
  const installer = {
    prepared,
    restarts: 0,
    check: async () => {},
    async prepare({ path, ...archive }: Archive) { prepared.push({ ...archive, content: await readFile(path, 'utf8') }) },
    async restart() { installer.restarts++; await new Promise(() => {}) },
  } satisfies Installer & Record<string, unknown>
  return installer
}

/** Version 1.2.0 of the app, which looks for newer ones at a stand-in for GitHub, but not by itself unless the test wants that. */
async function installed({ byItself = false, ...options }: Partial<UpdateOptions> & { byItself?: boolean } = {}) {
  const github = await releasesStandIn()
  onTestFinished(() => github.close())
  const folder = await emptyFolder()
  if (!byItself) await writeFile(join(folder, 'updates.json'), '{"looksByItself":false}')
  const installer = testInstaller()
  const start = () => {
    const updates = openUpdates({ version: '1.2.0', macOS: '13.7.2', address: github.address, fetch, folder, installer, idle: async () => {}, ...options })
    onTestFinished(() => updates.close())
    return updates
  }
  return { github, folder, installer, start, updates: start() }
}

it('tells of a newer version and what is new in it', async () => {
  const { github, updates } = await installed()
  expect(updates.state()).toMatchObject({ version: '1.2.0', fromSource: false, release: null, lookedAt: null })
  github.publish('1.10.0', { news: 'Draws **faster**.' })
  await updates.look()
  expect(updates.state()).toMatchObject({
    release: { version: '1.10.0', news: 'Draws **faster**.', page: expect.stringMatching(/\/v1\.10\.0$/) }, step: 'none', problem: null, lookedAt: expect.any(Number),
  })
  // How to install it by hand is for those who read it at GitHub, which writes lines as Windows does.
  github.publish('1.10.0', { news: 'Drag it to **Applications**.\r\n\r\n## What is new\r\n\r\nDraws faster.\r\n## Also\r\nNothing.' })
  await updates.look()
  expect(updates.state().release?.news).toBe('Draws faster.\r\n## Also\r\nNothing.')
})

it('does not tell of a version that is not newer, or whose number it does not understand', async () => {
  const { github, updates } = await installed()
  for (const version of ['1.2.0', '1.1.9', '0.10.0', '2.0.0-beta.1', 'next']) {
    github.publish(version)
    await updates.look()
    expect(updates.state()).toMatchObject({ release: null, step: 'none', problem: null, lookedAt: expect.any(Number) })
  }
  // One that was newer may have been taken back.
  github.publish('1.2.1')
  await updates.look()
  expect(updates.state().release?.version).toBe('1.2.1')
  github.publish('1.2.0')
  await updates.look()
  expect(updates.state().release).toBeNull()
})

const HOUR = 60 * 60_000
/** Lets the test decide what time it is. Answers still take the time they take. */
function ownClock() {
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
  onTestFinished(() => { vi.useRealTimers() })
}

it('looks by itself at start and once a day, until the user switches that off', async () => {
  ownClock()
  const { github, start, updates } = await installed({ byItself: true })
  github.publish('1.2.0')
  const looked = () => github.requests.length
  await vi.waitFor(() => expect(updates.state().lookedAt).not.toBeNull())
  vi.advanceTimersByTime(23 * HOUR)
  expect(looked()).toBe(1)
  vi.advanceTimersByTime(HOUR)
  await vi.waitFor(() => expect(looked()).toBe(2))

  await updates.lookByItself(false)
  vi.advanceTimersByTime(72 * HOUR)
  // The next start knows that, and the user can still look.
  const again = start()
  expect(again.state().looksByItself).toBe(false)
  await again.look()
  expect(looked()).toBe(3)
  await again.lookByItself(true)
  expect(start().state().looksByItself).toBe(true)
})

it('says nothing without a connection, unless the user looks, and tries again after an hour', async () => {
  ownClock()
  const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
  const { github, updates } = await installed({ byItself: true })
  const seen: (string | null)[] = []
  updates.onChange(({ problem }) => seen.push(problem))
  const NO_ANSWER = 'HiggsFlow did not get an answer from GitHub, where its versions are. Look again later.'
  github.answer('/latest', (response) => response.destroy())
  await vi.waitFor(() => expect(github.requests).toHaveLength(1))
  await vi.waitFor(() => expect(updates.state().step).toBe('none'))
  expect(seen).not.toContain(NO_ANSWER)
  // Too many requests from this address, for example.
  github.answer('/latest', (response) => response.writeHead(403).end('{}'))
  vi.advanceTimersByTime(HOUR)
  await vi.waitFor(() => expect(github.requests).toHaveLength(2))
  await updates.look()
  expect(updates.state()).toMatchObject({ problem: NO_ANSWER, step: 'none', lookedAt: null })
  // What is usual is not noted as an error.
  expect(errors).not.toHaveBeenCalled()

  github.publish('1.3.0')
  vi.advanceTimersByTime(HOUR)
  await vi.waitFor(() => expect(updates.state()).toMatchObject({ release: { version: '1.3.0' }, problem: null }))
  // What is known stays known.
  github.answer('/latest', (response) => response.end('<html>'))
  await updates.look()
  expect(updates.state()).toMatchObject({ release: { version: '1.3.0' }, problem: NO_ANSWER })
  errors.mockRestore()
})

it('tells a user who looks while it already looks by itself', async () => {
  const { github, updates } = await installed({ byItself: true })
  await updates.look()
  expect(updates.state()).toMatchObject({ step: 'none', problem: expect.stringContaining('did not get an answer') })
  expect(github.requests).toHaveLength(1)
})

it('sends nothing about the user, the Mac or the app', async () => {
  const { github, installer, updates } = await installed()
  const { feedPath, archivePath } = github.publish('1.3.0')
  await updates.look()
  await updates.install()
  await updates.look()
  expect(installer.prepared).toHaveLength(1)
  expect(github.requests.map(({ path }) => path)).toEqual(['/latest', feedPath, archivePath])
  for (const { headers } of github.requests) {
    expect(headers).toEqual({ host: expect.any(String), connection: 'keep-alive', accept: '*/*', 'accept-language': '*', 'user-agent': 'HiggsFlow', 'accept-encoding': expect.any(String), 'sec-fetch-mode': 'cors' })
  }
})

/** As `installed`, when it has found version 1.3.0. */
async function found(options?: Partial<UpdateOptions>) {
  const app = await installed(options)
  const paths = app.github.publish('1.3.0')
  await app.updates.look()
  const steps: string[] = []
  app.updates.onChange(({ step, downloaded }) => { if (steps.at(-1) !== `${step} ${downloaded}`) steps.push(`${step} ${downloaded}`) })
  return { ...app, ...paths, steps, leftOver: async () => (await readdir(app.folder)).filter((name) => name !== 'updates.json') }
}

it('downloads the new version when the user agrees, shows how far it is, and has it checked', async () => {
  const { github, archivePath, installer, updates, steps, leftOver } = await found()
  expect(github.requests).toHaveLength(1)
  const more = Promise.withResolvers<void>()
  github.answer(archivePath, async (response) => {
    response.write('Higgs')
    await more.promise
    response.end('Flow 1.3.0')
  })
  const done = updates.install()
  await vi.waitFor(() => expect(updates.state()).toMatchObject({ step: 'downloading', downloaded: 1 / 3 }))
  // Nothing else is looked for meanwhile, and nothing is downloaded twice.
  await updates.look()
  await updates.install()
  more.resolve()
  await done
  expect(steps).toEqual(['downloading 0', `downloading ${1 / 3}`, 'downloading 1', 'checking 1', 'ready 1'])
  expect(installer.prepared).toEqual([{
    version: '1.3.0', content: 'HiggsFlow 1.3.0', size: 15, sha256: '1234b879856ffbc246fa94c3ff11d2c1cabe7ff9428051969e948b281b009ded',
  }])
  expect(github.requests).toHaveLength(3)
  expect(await leftOver()).toEqual([])
})

it('refuses what is damaged or not whole, and can try again', async () => {
  const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
  const { github, archivePath, installer, updates, leftOver } = await found()
  const DAMAGED = 'What was downloaded is damaged, so it was not installed.'
  const BROKE_OFF = 'The download broke off. Try again when you have a good connection.'
  for (const [archive, problem] of [
    // As long as the right one.
    ['HiggsFlow 1.3.x', DAMAGED],
    ['HiggsFlow 1.3', DAMAGED],
    ['HiggsFlow 1.3.0 and more', DAMAGED],
    [null, BROKE_OFF],
  ] as const) {
    github.answer(archivePath, archive === null ? null : (response) => response.end(archive))
    await updates.install()
    expect(updates.state()).toMatchObject({ step: 'none', problem, release: { version: '1.3.0' } })
  }
  // It ends in the middle.
  github.answer(archivePath, (response) => {
    response.setHeader('content-length', 15).write('Higgs')
    setTimeout(() => response.destroy(), 50)
  })
  await updates.install()
  expect(updates.state()).toMatchObject({ step: 'none', problem: BROKE_OFF })
  expect(installer.prepared).toEqual([])
  expect(await leftOver()).toEqual([])
  expect(errors).not.toHaveBeenCalled()

  github.answer(archivePath, (response) => response.end('HiggsFlow 1.3.0'))
  await updates.install()
  expect(updates.state()).toMatchObject({ step: 'ready', problem: null })
  expect(installer.prepared).toMatchObject([{ content: 'HiggsFlow 1.3.0' }])
  errors.mockRestore()
})

it('takes a version only from a release that describes it', async () => {
  const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
  const { github, feedPath, archivePath, installer, updates } = await found()
  const CANNOT = 'HiggsFlow could not install this version.'
  for (const [answer, problem] of [['{"releases":[]}', CANNOT], ['<html>', CANNOT]] as const) {
    github.answer(feedPath, (response) => response.end(answer))
    await updates.install()
    expect(updates.state()).toMatchObject({ step: 'none', problem })
  }
  // A version from before there were updates.
  github.publish('1.3.0', { assets: ['HiggsFlow-1.3.0.dmg'] })
  await updates.look()
  await updates.install()
  expect(updates.state()).toMatchObject({ step: 'none', problem: 'This version has nothing that HiggsFlow can install by itself.' })
  expect(github.requests.map(({ path }) => path)).not.toContain(archivePath)
  expect(installer.prepared).toEqual([])
  errors.mockRestore()
})

it('goes on with the present version when the new one is not from the same developer, or cannot be put in its place', async () => {
  const { github, archivePath, installer, updates, leftOver } = await found()
  installer.check = async () => { throw new Refusal('Move HiggsFlow first.') }
  await updates.install()
  expect(updates.state()).toMatchObject({ step: 'none', problem: 'Move HiggsFlow first.' })
  // That was known before anything was downloaded.
  expect(github.requests.map(({ path }) => path)).not.toContain(archivePath)
  installer.check = async () => {}
  installer.prepare = async () => { throw new Refusal('It is from somebody else.') }
  await updates.install()
  expect(updates.state()).toMatchObject({ step: 'none', problem: 'It is from somebody else.' })
  await updates.restart()
  expect(installer.restarts).toBe(0)
  expect(await leftOver()).toEqual([])
})

it('keeps the version that works when the Mac is too old for the new one', async () => {
  const { github, archivePath, installer, updates } = await found()
  for (const macOS of ['15.0', '13.10', '14']) {
    github.publish('1.3.0', { macOS })
    await updates.install()
    expect(updates.state()).toMatchObject({ step: 'none', problem: `Version 1.3.0 needs macOS ${macOS} or newer, and this Mac has 13.7.2.`, release: { version: '1.3.0' } })
  }
  // That was known before anything was downloaded.
  expect(github.requests.map(({ path }) => path)).not.toContain(archivePath)
  github.publish('1.3.0', { macOS: '13.7.2' })
  await updates.install()
  expect(updates.state()).toMatchObject({ step: 'ready', problem: null })
  expect(installer.prepared).toHaveLength(1)
})

it('needs room for the new version, so that the database never runs out of it', async () => {
  const { github, archivePath, updates } = await found({ freeSpace: async () => 64 * 1024 * 1024 })
  await updates.install()
  expect(updates.state()).toMatchObject({ step: 'none', problem: 'There is not enough space on the disk. Free 1 MB and try again.' })
  expect(github.requests.map(({ path }) => path)).not.toContain(archivePath)
})

it('stops a download when the user wants, and leaves nothing of it', async () => {
  const { github, archivePath, installer, updates, leftOver } = await found()
  github.answer(archivePath, (response) => response.write('Higgs'))
  const done = updates.install()
  await vi.waitFor(() => expect(updates.state().downloaded).toBeGreaterThan(0))
  expect(await leftOver()).toEqual(['update'])
  updates.stop()
  await done
  expect(updates.state()).toMatchObject({ step: 'none', problem: null, release: { version: '1.3.0' } })
  expect(await leftOver()).toEqual([])
  expect(installer.prepared).toEqual([])
})

it('restarts once nothing would be broken off, unless the user thinks otherwise', async () => {
  let exporting = Promise.withResolvers<void>()
  const signals: AbortSignal[] = []
  const { installer, updates } = await found({ idle: (calledOff) => { signals.push(calledOff); return exporting.promise } })
  await updates.restart()
  expect(updates.state().step).toBe('none')
  await updates.install()
  void updates.restart()
  expect(updates.state().step).toBe('waiting')
  updates.stop()
  expect(updates.state().step).toBe('ready')
  exporting.resolve()
  await exporting.promise
  expect(installer.restarts).toBe(0)
  expect(signals.map(({ aborted }) => aborted)).toEqual([true])

  exporting = Promise.withResolvers()
  void updates.restart()
  expect(updates.state().step).toBe('waiting')
  expect(installer.restarts).toBe(0)
  exporting.resolve()
  await vi.waitFor(() => expect(installer.restarts).toBe(1))
  // It is too late to stop it now. What began at the last moment is waited for while the app closes.
  updates.stop()
  expect(updates.state().step).toBe('waiting')
  exporting = Promise.withResolvers()
  let closed = false
  const closing = updates.close().then(() => { closed = true })
  await new Promise((resolve) => setTimeout(resolve, 20))
  expect(closed).toBe(false)
  exporting.resolve()
  await closing
  expect(signals.map(({ aborted }) => aborted)).toEqual([true, false, false])
})

it('quits without waiting for that when the user did not restart', async () => {
  const { updates } = await found({ idle: () => new Promise(() => {}) })
  await updates.install()
  await updates.close()
})

it('goes on when the restart fails', async () => {
  const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
  let signal: AbortSignal | undefined
  const { installer, updates } = await found({ idle: async (calledOff) => { signal = calledOff } })
  await updates.install()
  installer.restart = async () => { throw new Error('No') }
  await updates.restart()
  expect(signal!.aborted).toBe(true)
  expect(updates.state()).toMatchObject({ step: 'none', problem: 'HiggsFlow could not install this version.', release: { version: '1.3.0' } })
  errors.mockRestore()
})

it('never looks from a copy that was made from the source', async () => {
  const { github, updates } = await installed({ byItself: true, installer: null })
  github.publish('1.3.0')
  await updates.look()
  await updates.lookByItself(true)
  await updates.install()
  expect(updates.state()).toMatchObject({ fromSource: true, release: null, step: 'none', problem: null })
  expect(github.requests).toEqual([])
})
