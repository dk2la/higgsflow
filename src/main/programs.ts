import { execFile } from 'node:child_process'
import { access, constants, open, readFile, realpath, rename, stat, writeFile } from 'node:fs/promises'
import { homedir, userInfo } from 'node:os'
import { basename, delimiter, dirname, isAbsolute, join } from 'node:path'
import { promisify } from 'node:util'
import { noteError } from '../shared/errorNotes'
import { PROGRAM_IDS, PROGRAM_NAMES, type ProgramId, type ProgramPlace } from '../shared/programs'
import { askShell } from './shellFolders'

/** The others are commands, and named like their ids. */
const APPS: Partial<Record<ProgramId, { name: string; bundleId: string }>> = {
  blender: { name: 'Blender', bundleId: 'org.blenderfoundation.blender' },
}

export interface PlacesToLook {
  /** Where commands usually are. */
  folders: string[]
  /** Where apps usually are. */
  apps: string[]
  /** Knows the other folders with commands. `null` to do without. */
  shell: string | null
  /** In milliseconds. */
  shellTimeLimit?: number
  /** Knows apps in any folder: `mdfind`. `null` to do without. */
  spotlight: string | null
}

/** Where programs are on the user's Mac, first of all where their own installers and Homebrew put them. */
export function placesOnMac(): PlacesToLook {
  const inHome = (folder: string) => join(homedir(), folder)
  return {
    folders: [
      ...ownFolders(), '/opt/homebrew/bin', '/usr/local/bin',
      ...['.local/bin', '.claude/local', '.npm-global/bin', '.bun/bin', '.volta/bin', 'Library/pnpm'].map(inHome),
    ],
    apps: ['/Applications', inHome('Applications')],
    shell: process.env.SHELL || userInfo().shell || '/bin/zsh',
    spotlight: '/usr/bin/mdfind',
  }
}

/** For tests: a folder with stand-ins, so that no program of the user is started. */
export const onlyIn = (folder: string): PlacesToLook => ({ folders: [folder], apps: [folder], shell: null, spotlight: null })

/** There is nothing to start. The message is a sentence for the user. */
export class ProgramMissing extends Error {
  /** Where the user chose it, if they did. */
  readonly chosen: string | null

  constructor(message: string, chosen: string | null) {
    super(message)
    this.chosen = chosen
  }
}

/** Finds the programs of others that HiggsFlow starts, also when it was opened from Finder and does not get the paths of the shell. */
export interface Programs {
  /** Where the program is now. The user may move, remove or install it at any time. */
  find(id: ProgramId): Promise<ProgramPlace>
  /** What to start it with. Fails with a `ProgramMissing` if it is not there. */
  toStart(id: ProgramId): Promise<{ file: string; env: NodeJS.ProcessEnv }>
  /** Remembers the place the user chose, or with `null` looks by itself again. Fails with a sentence if nothing there can be started. */
  choose(id: ProgramId, path: string | null): Promise<void>
  /** Forgets what the shell said, so that it is asked again when that is needed. */
  lookAgain(): void
  /** A sentence for each program that is not where the user chose it any more. Does not search. */
  gone(): Promise<string[]>
}

type Chosen = Partial<Record<ProgramId, string>>

/** The places the user chose are kept in the file `remembered`. */
export function findPrograms(remembered: string, places: PlacesToLook): Programs {
  let chosen = readChosen(remembered)
  let asked: Promise<string[]> | undefined
  /** What the shell said last. */
  let said: string[] = []
  // All who need the answer wait for the same one, and it is kept: a shell can take seconds to start.
  const askOnce = () => (asked ??= (async () => (said = places.shell ? await askShell(places.shell, places.shellTimeLimit ?? 10_000) : []))())

  async function search(id: ProgramId): Promise<string | null> {
    const app = APPS[id]
    if (app) {
      return await firstOf(id, places.apps.map((folder) => join(folder, `${app.name}.app`)))
        ?? firstOf(id, places.spotlight ? await knownToMac(places.spotlight, app.bundleId, (path) => fileOf(id, path)) : [])
    }
    const inFolders = (folders: string[]) => firstOf(id, folders.map((folder) => join(folder, id)))
    return await inFolders(places.folders) ?? inFolders(await askOnce())
  }

  async function find(id: ProgramId): Promise<ProgramPlace> {
    const place = (await chosen)[id]
    // Nothing else is started in place of what the user chose.
    if (place !== undefined) return { path: await firstOf(id, [place]), chosen: place }
    const path = await search(id)
    // The user may have chosen meanwhile.
    return (await chosen)[id] === undefined ? { path, chosen: null } : find(id)
  }

  return {
    find,
    async toStart(id) {
      const place = await find(id)
      if (!place.path) throw new ProgramMissing(place.chosen ? isGone(id, place.chosen) : `${PROGRAM_NAMES[id]} was not found on this Mac.`, place.chosen)
      const file = fileOf(id, place.path)
      // Another program reads a script, such as Node.js, and that one can be in a folder only the shell knows.
      if (await isScript(file)) await askOnce()
      const folders = [dirname(file), ...said, ...places.folders, ...ownFolders()]
      return { file, env: { ...process.env, PATH: [...new Set(folders)].join(delimiter) } }
    },
    async choose(id, path) {
      if (path !== null && !(await firstOf(id, [path]))) {
        throw new Error(`"${basename(path)}" is not a program that can be started, so nothing was changed.`)
      }
      const before = chosen
      const saving = before.then(async (all) => {
        const now = { ...all }
        if (path === null) delete now[id]
        else now[id] = path
        await writeFile(`${remembered}.new`, JSON.stringify(now))
        await rename(`${remembered}.new`, remembered)
        return now
      })
      chosen = saving.catch(() => before)
      await saving
    },
    lookAgain() {
      asked = undefined
    },
    async gone() {
      const all = await chosen
      const sentences = await Promise.all(PROGRAM_IDS.map(async (id) => {
        const place = all[id]
        return place === undefined || (await firstOf(id, [place])) ? [] : [isGone(id, place)]
      }))
      return sentences.flat()
    },
  }
}

const isGone = (id: ProgramId, place: string) =>
  `${PROGRAM_NAMES[id]} is no longer at ${place}. Choose it again under "Installed programs" in the command menu (⌘K).`

async function readChosen(remembered: string): Promise<Chosen> {
  try {
    const read = JSON.parse(await readFile(remembered, 'utf8')) as Record<string, unknown> | null
    return Object.fromEntries(PROGRAM_IDS.flatMap((id) => {
      const place = read?.[id]
      return typeof place === 'string' && isAbsolute(place) ? [[id, place]] : []
    }))
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') noteError('The places chosen for programs could not be read', error)
    return {}
  }
}

/** The first of these places where the program can be started. */
async function firstOf(id: ProgramId, paths: string[]): Promise<string | null> {
  for (const path of paths) if (await canBeStarted(fileOf(id, path))) return path
  return null
}

/** The file to start. An app is a folder with that file in it. */
const fileOf = (id: ProgramId, path: string): string => {
  const app = APPS[id]
  return app && path.endsWith('.app') ? join(path, 'Contents', 'MacOS', app.name) : path
}

async function canBeStarted(file: string): Promise<boolean> {
  try {
    await access(file, constants.X_OK)
    return (await stat(file)).isFile()
  } catch {
    return false
  }
}

async function isScript(file: string): Promise<boolean> {
  const handle = await open(file).catch(() => null)
  try {
    return (await handle?.read(Buffer.alloc(2), 0, 2))?.buffer.toString() === '#!'
  } finally {
    await handle?.close()
  }
}

/** Those the app was started with. When it was opened from Finder, only the ones of the system. */
const ownFolders = () => (process.env.PATH ?? '').split(delimiter).filter((folder) => isAbsolute(folder))

/**
 * Where Spotlight knows an app with this id. Any app can say that it has this id, so one that somebody else may have put there is left
 * out. The user can still choose it.
 */
async function knownToMac(spotlight: string, bundleId: string, fileIn: (app: string) => string): Promise<string[]> {
  try {
    const { stdout } = await promisify(execFile)(spotlight, [`kMDItemCFBundleIdentifier == '${bundleId}'`], { timeout: 5000 })
    const apps = stdout.split('\n').filter((path) => path && !path.includes('/.Trash/'))
    const areOwn = await Promise.all(apps.map(async (app) => (await isOwn(app)) && isOwn(fileIn(app))))
    return apps.filter((_, index) => areOwn[index])
  } catch {
    return []
  }
}

/** `wheel` and `admin`: whoever is in them may change everything on the Mac anyway. */
const GROUPS_OF_SYSTEM = [0, 80]
/** Whether the file or folder and all folders above it belong to the user or the system, and no other user may write to them. */
async function isOwn(path: string): Promise<boolean> {
  try {
    const real = await realpath(path)
    // Another disk need not say whose its files are. The Mac then says that they are the user's.
    if (real.startsWith('/Volumes/')) return false
    for (let at = real; ; at = dirname(at)) {
      const { uid, gid, mode } = await stat(at)
      const mayOthersWrite = Boolean(mode & 0o002) || (Boolean(mode & 0o020) && !GROUPS_OF_SYSTEM.includes(gid))
      // With 0o1000 others can add something there, which is theirs then, but not replace what is not.
      if (![0, process.getuid!()].includes(uid) || (mayOthersWrite && !(mode & 0o1000))) return false
      if (at === dirname(at)) return true
    }
  } catch {
    return false
  }
}
