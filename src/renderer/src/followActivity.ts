import { ACTIVITY_PAGE, changedProject, type Change, type ShownEntry } from '../../shared/changes'

export interface Source {
  /** One page, newest first: the newest entries, or those before this one. */
  activity(projectId: string | null, before?: number): Promise<ShownEntry[]>
  onChange(listener: (change: Change) => void): () => void
}

export interface ActivityList {
  /** Newest first. */
  entries: ShownEntry[]
  /** Whether there are no older ones. */
  isAll: boolean
  /** Whether the entries are out of date, because they could not be read again. The next change tries again. */
  failed: boolean
}

/** Changes that come close together are read at once. */
const PAUSE_MS = 100

/**
 * Keeps the newest entries of a Project, or with `null` of the Model groups, up to date, and with `more` older ones too. They are
 * read again after each change, because undo, redo and typing also change entries that were there before.
 */
export function followActivity(source: Source, projectId: string | null, show: (list: ActivityList) => void) {
  let list: ActivityList = { entries: [], isAll: false, failed: false }
  /** The last entry to show, once the user asked for more than the newest page. */
  let oldest: number | null = null
  let stopped = false

  async function read(more: boolean): Promise<ActivityList> {
    let entries = await source.activity(projectId)
    let isAll = entries.length < ACTIVITY_PAGE
    const older = async () => {
      const page = await source.activity(projectId, entries.at(-1)!.id)
      entries.push(...page)
      isAll = page.length < ACTIVITY_PAGE
    }
    const last = more ? (oldest ?? list.entries.at(-1)?.id ?? null) : oldest
    if (last !== null) {
      while (!isAll && entries.at(-1)!.id > last) await older()
      const wanted = entries.filter(({ id }) => id >= last)
      isAll &&= wanted.length === entries.length
      entries = wanted
    }
    if (more && !isAll && entries.length) {
      await older()
      oldest = entries.at(-1)!.id
    }
    return { entries, isAll, failed: false }
  }

  let done: Promise<void> = Promise.resolve()
  function refresh(more = false): void {
    done = done.then(async () => {
      if (stopped) return
      list = await read(more).catch(() => ({ ...list, failed: true }))
      if (!stopped) show(list)
    })
  }

  let timer: ReturnType<typeof setTimeout> | undefined
  const stopListening = source.onChange((change) => {
    if (changedProject(change) !== projectId) return
    timer ??= setTimeout(() => { timer = undefined; refresh() }, PAUSE_MS)
  })
  refresh()
  return {
    more: () => refresh(true),
    stop() {
      stopped = true
      clearTimeout(timer)
      stopListening()
    },
  }
}
