import { z } from 'zod'

/** The programs of the Agents expect an answer to begin within a minute, and what takes long may take many. So they ask again. */
const LONGEST = 45

/** An input for tools that wait. */
export const secondsToWait = z.number()
  .min(0, 'Give the seconds to wait, or 0 for none.').max(LONGEST, `Wait for ${LONGEST} seconds at most, and then ask again.`)
  .default(LONGEST).describe(`How long to wait for the end, at most ${LONGEST} seconds. 0 only looks.`)

interface Awaited<Look> {
  look(): Promise<Look>
  isOver(look: Look): boolean
  /** Calls back whenever another look may be different. Returns a function that stops it. */
  listen(changed: () => void): () => void
  seconds: number
  /** Aborted when nobody waits for the answer any more. */
  signal: AbortSignal
}

/** Looks until it is over or the time is up. Gives the last look. */
export async function waitFor<Look>({ look, isOver, listen, seconds, signal }: Awaited<Look>): Promise<Look> {
  const enough = AbortSignal.any([signal, AbortSignal.timeout(Math.round(seconds * 1000))])
  let wake = () => {}
  enough.addEventListener('abort', () => wake())
  const stop = listen(() => wake())
  try {
    for (;;) {
      // Before the look, so that no change is missed that comes during it.
      const changed = new Promise<void>((resolve) => { wake = resolve })
      const seen = await look()
      if (isOver(seen) || enough.aborted) return seen
      await changed
    }
  } finally {
    stop()
  }
}
