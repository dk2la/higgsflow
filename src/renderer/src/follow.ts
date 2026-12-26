import { applyChange, type Change, type Snapshot } from '../../shared/changes'

/** Where a copy of the core's data comes from. */
export interface Source {
  snapshot(): Promise<Snapshot>
  onChange(listener: (change: Change) => void): () => void
}

/**
 * Keeps a copy of the core's data: a snapshot first, then every change. When a revision is missing, it takes a new
 * snapshot. `show` gets the copy each time it is different.
 */
export function follow(source: Source, show: (snapshot: Snapshot) => void, failed: (error: unknown) => void) {
  let copy: Snapshot | null = null
  let fetching = false
  /** Changes that arrived while a snapshot was on its way. */
  let waiting: Change[] = []

  function take(change: Change): void {
    if (fetching) {
      waiting.push(change)
      return
    }
    const next = copy && applyChange(copy, change)
    if (!next) void refresh()
    else if (next !== copy) show((copy = next))
  }

  async function refresh(): Promise<void> {
    fetching = true
    try {
      copy = await source.snapshot()
      show(copy)
    } catch (error) {
      // The changes that waited are in the next snapshot.
      waiting = []
      failed(error)
    }
    fetching = false
    const arrived = waiting
    waiting = []
    for (const change of arrived) take(change)
  }

  const stop = source.onChange(take)
  void refresh()
  return {
    /** For a change the window hears of in another way, as the answer to its own Action. */
    take,
    stop,
  }
}
