import { copyFile, mkdir, readdir, rename, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { isAlmostFull } from './diskSpace'
import { Refusal } from './refusal'

const KEPT = 7
/** The name of a backup until it is complete, so that one cut short by a crash is never offered. */
const UNFINISHED = 'unfinished'

/** A time as part of a file name, such as `2026-12-26T12-00-00.000Z`. */
export const stamp = (at: number): string => new Date(at).toISOString().replaceAll(':', '-')

/** Follows the time in the name of a backup that was made before an upgrade. */
const BEFORE_UPGRADE = ' before an upgrade'

interface Backup {
  at: number
  /** Its folder. */
  name: string
  beforeUpgrade: boolean
}

/** What the name of a backup says, or `null` for anything else in the folder. */
function backupCalled(name: string): Backup | null {
  const beforeUpgrade = name.endsWith(BEFORE_UPGRADE)
  const time = beforeUpgrade ? name.slice(0, -BEFORE_UPGRADE.length) : name
  const at = Date.parse(time.replace(/T(\d\d)-(\d\d)-/, 'T$1:$2:'))
  return !Number.isNaN(at) && stamp(at) === time ? { at, name, beforeUpgrade } : null
}

export class NoRoom extends Error {}

/** A file changed this shortly before it was copied (in ms) may change again without a new time on a coarse clock. */
const RECENT = 1000
/** Few, because everything else that uses files, such as an Action, waits behind them. */
const AT_ONCE_BESIDE_WORK = 2

interface DatabaseFile {
  /** Below the database folder. */
  path: string
  size: number
  changedAt: number
  /** Different after every change. */
  version: string
}

/** Copies of the database folder in `backups`, each named after its time and why it was made. They hold the database only, not the media. */
export class Backups {
  readonly #folder: string
  readonly #database: string
  readonly #freeSpace: () => Promise<number>
  /** What `prepare` copied, by path: the version of each file, or `null` when it has to be copied again. */
  #prepared = new Map<string, string | null>()

  constructor(dataFolder: string, freeSpace: () => Promise<number>) {
    this.#folder = join(dataFolder, 'backups')
    this.#database = join(dataFolder, 'database')
    this.#freeSpace = freeSpace
  }

  /** The times of the complete ones, newest first. */
  async list(): Promise<number[]> {
    return (await this.#all()).map(({ at }) => at)
  }

  async #all(): Promise<Backup[]> {
    const names = await readdir(this.#folder).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return []
      throw error
    })
    return names.map(backupCalled).filter((backup) => backup !== null).sort((a, b) => b.at - a.at)
  }

  /**
   * Copies most of the next backup while the database is in use. What changes meanwhile is copied again by `make`,
   * which then takes little time.
   */
  async prepare(): Promise<void> {
    const unfinished = join(this.#folder, UNFINISHED)
    this.#prepared.clear()
    await rm(unfinished, { recursive: true, force: true })
    const began = Date.now()
    const files = await filesOf(this.#database, AT_ONCE_BESIDE_WORK)
    await this.#needRoomFor(files)
    await copyFiles(files, this.#database, unfinished, AT_ONCE_BESIDE_WORK, ({ path, changedAt, version }) => {
      this.#prepared.set(path, changedAt < began - RECENT ? version : null)
    })
  }

  /** Makes a backup and returns the time that names it. The caller makes sure that nothing is written to the database meanwhile. */
  async make(now: number, { beforeUpgrade = false } = {}): Promise<number> {
    const taken = await this.list()
    let at = now
    while (taken.includes(at)) at++
    const unfinished = join(this.#folder, UNFINISHED)
    const prepared = this.#prepared
    this.#prepared = new Map()
    if (!prepared.size) await rm(unfinished, { recursive: true, force: true })
    const files = await filesOf(this.#database)
    const changed = files.filter(({ path, version }) => prepared.get(path) !== version)
    await this.#needRoomFor(changed)
    await copyFiles(changed, this.#database, unfinished)
    for (const { path } of files) prepared.delete(path)
    // Those left are gone from the database since.
    for (const path of prepared.keys()) await rm(join(unfinished, path), { force: true })
    await rename(unfinished, join(this.#folder, stamp(at) + (beforeUpgrade ? BEFORE_UPGRADE : '')))
    return at
  }

  /**
   * Leaves the last ones, and the one from before the last upgrade however old it is: no newer one has the data in the form it had
   * then. Call it only while the database is known to open: until then an older backup may be the one that is needed.
   */
  async removeOld(): Promise<void> {
    const all = await this.#all()
    const lastOfOldForm = all.find(({ beforeUpgrade }) => beforeUpgrade)
    for (const backup of all.slice(KEPT)) if (backup !== lastOfOldForm) await this.remove(backup.at)
  }

  async remove(at: number): Promise<void> {
    // Removing takes several steps, and what is left after a crash must not look like a backup.
    const unfinished = join(this.#folder, UNFINISHED)
    await rm(unfinished, { recursive: true, force: true })
    await rename(await this.#pathOf(at), unfinished)
    await rm(unfinished, { recursive: true, force: true })
  }

  /** Puts a copy of a backup at a path, because opening a database changes it. */
  async copyTo(at: number, path: string): Promise<void> {
    await rm(path, { recursive: true, force: true })
    const backup = await this.#pathOf(at)
    const files = await filesOf(backup)
    await this.#needRoomFor(files)
    await copyFiles(files, backup, path)
  }

  async #pathOf(at: number): Promise<string> {
    return join(this.#folder, (await this.#all()).find((backup) => backup.at === at)?.name ?? stamp(at))
  }

  async #needRoomFor(files: DatabaseFile[]): Promise<void> {
    const size = files.reduce((sum, file) => sum + file.size, 0)
    if (isAlmostFull((await this.#freeSpace()) - size)) throw new NoRoom('There is not enough free space for a copy of the database')
  }
}

/** Every file in a database folder. One that disappears meanwhile is left out. */
async function filesOf(folder: string, atOnce = Infinity): Promise<DatabaseFile[]> {
  const entries = (await readdir(folder, { recursive: true, withFileTypes: true })).filter((entry) => entry.isFile())
  const files: DatabaseFile[] = []
  await each(entries, atOnce, async (entry) => {
    const path = join(entry.parentPath, entry.name)
    const { size, mtimeMs, mtimeNs } = await stat(path, { bigint: true }).catch(unlessMissing) ?? {}
    if (size === undefined) return
    files.push({ path: path.slice(folder.length + 1), size: Number(size), changedAt: Number(mtimeMs), version: `${mtimeNs} ${size}` })
  })
  return files
}

/** Copies files of a database folder, and all its folders, because PGlite needs the empty ones too. */
async function copyFiles(files: DatabaseFile[], from: string, to: string, atOnce = Infinity, copied: (file: DatabaseFile) => void = () => {}) {
  await mkdir(to, { recursive: true })
  for (const entry of await readdir(from, { recursive: true, withFileTypes: true })) {
    if (entry.isDirectory()) await mkdir(join(to, entry.parentPath.slice(from.length), entry.name), { recursive: true })
  }
  await each(files, atOnce, async (file) => {
    const done = await copyFile(join(from, file.path), join(to, file.path)).then(() => true, unlessMissing)
    if (done) copied(file)
  })
}

function unlessMissing(error: NodeJS.ErrnoException): undefined {
  if (error.code !== 'ENOENT') throw error
}

/** Does the work for each item, some at once. If one fails, it still waits for those under way, so that nothing goes on afterwards. */
async function each<T>(items: T[], atOnce: number, work: (item: T) => Promise<void>): Promise<void> {
  const left = items.values()
  const workers = Array.from({ length: Math.min(atOnce, items.length) }, async () => {
    for (const item of left) await work(item)
  })
  const failed = (await Promise.allSettled(workers)).find((worker) => worker.status === 'rejected')
  if (failed) throw failed.reason
}

/** Thrown when the data cannot be opened although the disk has room and it is not from a newer version. */
export class CannotOpen extends Refusal {
  /** The time of the newest backup that opens, for `restoreBackup`. */
  readonly backup: number | null

  constructor(reason: string, backup: number | null, options?: ErrorOptions) {
    super(reason, options)
    this.backup = backup
  }
}
