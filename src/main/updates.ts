import { createHash } from 'node:crypto'
import { createWriteStream, readFileSync } from 'node:fs'
import { mkdir, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { z } from 'zod'
import { freeSpaceOf, needRoom } from '../core/diskSpace'
import { Refusal } from '../core/refusal'
import { noteError } from '../shared/errorNotes'
import type { Release, UpdateState } from '../shared/updates'

/** A downloaded version. */
export interface Archive {
  version: string
  path: string
  sha256: string
  /** In bytes. */
  size: number
}

/** Puts a downloaded version in the place of the one that runs. Rejects with a `Refusal` if the user can be told why it does not. */
export interface Installer {
  /** Whether it could do so, before anything is downloaded. */
  check(): Promise<void>
  /** Refuses a version that is not from the developer of this one. Otherwise it is installed when the app ends. */
  prepare(archive: Archive): Promise<void>
  /** Ends the app and starts the prepared version. Rejects if that does not work. */
  restart(): Promise<void>
}

export interface UpdateOptions {
  /** The version that runs. */
  version: string
  /** The version of macOS it runs on. */
  macOS: string
  /** Where GitHub tells what the newest release is. */
  address: string
  fetch: typeof fetch
  /** The app's own folder. */
  folder: string
  /** `null` for a copy that cannot become another version, because it was made from the source. It never looks for one. */
  installer: Installer | null
  /** Resolves when ending the app would break nothing off. Until the restart is called off, nothing more is sent to Higgsfield. */
  idle(calledOff: AbortSignal): Promise<void>
  freeSpace?: (folder: string) => Promise<number>
}

/** What only the user can do: no Agent decides which version runs. */
export interface Updates {
  state(): UpdateState
  onChange(listener: (state: UpdateState) => void): void
  /** Asks GitHub now. When that does not work, the state says so. */
  look(): Promise<void>
  lookByItself(on: boolean): Promise<void>
  /** Downloads the newer version and has it checked. Nothing of it runs before the app has ended. */
  install(): Promise<void>
  /** Ends the app as soon as nothing would be broken off, and starts the new version. */
  restart(): Promise<void>
  /** Gives up the download, or the wait for the restart. */
  stop(): void
  /** For quitting. Before a restart it waits for what began at the last moment. */
  close(): Promise<void>
}

const HOUR = 60 * 60_000
const DAY = 24 * HOUR
const PATIENCE_MS = 30_000
/** GitHub refuses a request without a name. It gets this one instead of what would describe the Mac. */
const HEADERS = { 'user-agent': 'HiggsFlow', 'accept-language': '*' }
/** The archive, what is in it, and the version that is replaced are all there for a moment. */
const TIMES_THE_SIZE = 6

const ADDRESS = z.url({ protocol: /^https?$/ })
/** What GitHub says about a release, as far as the app needs it. */
const RELEASE = z.object({
  tag_name: z.string(), body: z.string().nullish(), html_url: ADDRESS, assets: z.array(z.object({ name: z.string(), browser_download_url: ADDRESS })),
})
/** What `build/downloads.mjs` writes into `update.json`. */
const FEED = z.object({ releases: z.array(z.object({
  updateTo: z.object({ version: z.string(), url: ADDRESS, sha256: z.string().regex(/^[0-9a-f]{64}$/), size: z.int().positive(),
    // The oldest macOS it runs on.
    minimumSystemVersion: z.string().optional(),
  }),
})) })

/** Something was not answered, or not as it should be. That is no error of the app. */
class NoAnswer extends Error {}

/** Before this heading, `build/draft.mjs` says how to install the app by hand. */
const newsIn = (text: string): string => text.replace(/^[^]*?^## What is new\s*$\s*/m, '')

/** Not for one for a trial, for example. */
const isReleased = (version: string): boolean => /^\d+\.\d+\.\d+$/.test(version)

/** Goes by one number after the other. One that is not there counts as 0. */
function isLower(version: string, than: string): boolean {
  const [numbers, others] = [version, than].map((each) => each.split('.').map(Number)) as [number[], number[]]
  const different = others.findIndex((number, index) => number !== (numbers[index] ?? 0))
  return different >= 0 && (numbers[different] ?? 0) < others[different]!
}
const isNewer = (version: string, than: string): boolean => isReleased(version) && isReleased(than) && isLower(than, version)

/** Finds newer versions of the app and installs one when the user agrees. Requests carry nothing but what is asked for. */
export function openUpdates({ version, macOS, address, fetch, folder, installer, idle, freeSpace = freeSpaceOf }: UpdateOptions): Updates {
  const settings = join(folder, 'updates.json')
  const downloads = join(folder, 'update')
  let state: UpdateState = {
    version, fromSource: !installer, looksByItself: readSettings(settings), lookedAt: null, release: null, step: 'none', downloaded: 0, problem: null,
  }
  const listeners: ((state: UpdateState) => void)[] = []
  function change(news: Partial<UpdateState>): void {
    state = { ...state, ...news }
    for (const listener of listeners) listener(state)
  }

  async function ask(from: string, signal: AbortSignal): Promise<Response> {
    const response = await fetch(from, { headers: HEADERS, credentials: 'omit', signal }).catch((error: unknown) => {
      throw new NoAnswer('No answer came', { cause: error })
    })
    if (!response.ok) throw new NoAnswer(`The answer was ${response.status}`)
    return response
  }

  /** Where the newer version says what its archive is. */
  let feed: string | undefined
  async function findNewest(): Promise<void> {
    const lookedAt = Date.now()
    const { tag_name: tag, body, html_url: page, assets } = RELEASE.parse(await (await ask(address, AbortSignal.timeout(PATIENCE_MS))).json())
    const newest: Release = { version: tag.replace(/^v/, ''), news: newsIn(body ?? ''), page }
    feed = assets.find(({ name }) => name === 'update.json')?.browser_download_url
    change({ release: isNewer(newest.version, version) ? newest : null, lookedAt })
  }

  /** Answers with why it did not work, or `null`. */
  let looking: Promise<string | null> | undefined
  function look(): Promise<string | null> {
    if (!installer || !['none', 'looking'].includes(state.step)) return Promise.resolve(null)
    return (looking ??= (async () => {
      change({ step: 'looking', problem: null })
      const problem = await findNewest().then(() => null, (error: unknown) => {
        if (!(error instanceof NoAnswer)) noteError('What GitHub said about the newest version was not understood', error)
        return 'HiggsFlow did not get an answer from GitHub, where its versions are. Look again later.'
      })
      looking = undefined
      change({ step: 'none' })
      return problem
    })())
  }
  /** Says nothing when it does not work, and tries again an hour later. */
  function lookIfDue(): void {
    if (state.looksByItself && (state.lookedAt === null || Math.abs(Date.now() - state.lookedAt) >= DAY)) void look()
  }

  async function download({ version }: Release, signal: AbortSignal): Promise<Archive> {
    if (!feed) throw new Refusal('This version has nothing that HiggsFlow can install by itself.')
    const { releases } = FEED.parse(await (await ask(feed, signal)).json())
    const update = releases.find(({ updateTo }) => updateTo.version === version)?.updateTo
    if (!update) throw new Error('This release describes another version')
    const { minimumSystemVersion: needed } = update
    // The Mac would not open it, and the version that works would be gone.
    if (needed !== undefined && isLower(macOS, needed)) {
      throw new Refusal(`Version ${update.version} needs macOS ${needed} or newer, and this Mac has ${macOS}.`)
    }
    needRoom(await freeSpace(folder), update.size * TIMES_THE_SIZE)

    const { body } = await ask(update.url, signal)
    const hash = createHash('sha256')
    let size = 0
    async function* counted() {
      try {
        for await (const part of body ?? []) {
          size += part.length
          if (size > update!.size) return
          hash.update(part)
          const downloaded = size / update!.size
          if (downloaded - state.downloaded >= 0.01) change({ downloaded })
          yield part
        }
      } catch (error) {
        throw new NoAnswer('The download broke off', { cause: error })
      }
    }
    await mkdir(downloads, { recursive: true })
    const path = join(downloads, 'HiggsFlow.zip')
    await pipeline(counted, createWriteStream(path), { signal })
    if (size !== update.size || hash.digest('hex') !== update.sha256) throw new Refusal('What was downloaded is damaged, so it was not installed.')
    return { version, path, sha256: update.sha256, size }
  }

  let stopping = new AbortController()
  async function install(): Promise<void> {
    await looking
    const { release } = state
    if (!installer || !release || state.step !== 'none') return
    const { signal } = (stopping = new AbortController())
    change({ step: 'downloading', downloaded: 0, problem: null })
    try {
      await installer.check()
      const archive = await download(release, signal)
      change({ step: 'checking' })
      await installer.prepare(archive)
      change({ step: 'ready' })
    } catch (error) {
      change({ step: 'none', problem: signal.aborted ? null : reasonOf(error) })
    } finally {
      await tidy()
    }
  }
  const tidy = () => rm(downloads, { recursive: true, force: true }).catch((error: unknown) => noteError('What was downloaded was not removed', error))

  let restarting = false
  let calledOff = new AbortController()
  async function restart(): Promise<void> {
    if (state.step !== 'ready') return
    const mine = (calledOff = new AbortController())
    change({ step: 'waiting' })
    await idle(mine.signal)
    if (mine.signal.aborted) return
    restarting = true
    await installer!.restart().catch((error: unknown) => {
      restarting = false
      mine.abort()
      noteError('The new version was not started', error)
      change({ step: 'none', problem: 'HiggsFlow could not install this version.' })
    })
  }

  // The app may have ended while it downloaded something.
  void tidy()
  const timer = setInterval(lookIfDue, HOUR)
  lookIfDue()

  return {
    state: () => state,
    onChange: (listener) => { listeners.push(listener) },
    async look() {
      const problem = await look()
      if (problem) change({ problem })
    },
    async lookByItself(on) {
      change({ looksByItself: on })
      lookIfDue()
      await writeFile(`${settings}.new`, JSON.stringify({ looksByItself: on }))
      await rename(`${settings}.new`, settings)
    },
    install,
    restart,
    stop() {
      stopping.abort()
      if (state.step !== 'waiting' || restarting) return
      calledOff.abort()
      change({ step: 'ready' })
    },
    async close() {
      clearInterval(timer)
      stopping.abort()
      if (restarting) await idle(calledOff.signal)
    },
  }
}

/** Whether it looks by itself. It does unless the user switched that off. */
function readSettings(settings: string): boolean {
  try {
    return (JSON.parse(readFileSync(settings, 'utf8')) as { looksByItself?: unknown } | null)?.looksByItself !== false
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') noteError('Whether to look for new versions could not be read', error)
    return true
  }
}

/** What the user is told when a version was not installed. */
function reasonOf(error: unknown): string {
  if (error instanceof Refusal) return error.message
  if (error instanceof NoAnswer) return 'The download broke off. Try again when you have a good connection.'
  noteError('A new version was not installed', error)
  return 'HiggsFlow could not install this version.'
}
