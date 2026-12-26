import { writeSync } from 'node:fs'
import { openCore, type Core } from '../../src/core'
import type { Actor, Change, Snapshot } from '../../src/shared/changes'
import type { ActivityEntry } from '../../src/core/activity'

/** What the process that gets killed tells the test, one JSON object per line. */
export type Report =
  | { kind: 'opening' }
  | { kind: 'opened'; snapshot: Snapshot; newest: ActivityEntry | null; entries: number }
  | { kind: 'changed'; change: Change }
  | { kind: 'failed'; reason: string }

/** Written before going on, so that a kill cannot lose the report of a change that was confirmed. */
function report(message: Report): void {
  let left = Buffer.from(`${JSON.stringify(message)}\n`)
  while (left.length > 0) {
    try {
      left = left.subarray(writeSync(1, left))
    } catch (error) {
      const { code } = error as NodeJS.ErrnoException
      if (code === 'EPIPE') process.exit() // The test is gone.
      if (code !== 'EAGAIN') throw error
    }
  }
}

const ACTOR: Actor = { kind: 'agent', name: 'Crash test' }
const pick = <T>(list: T[]): T => list[Math.floor(Math.random() * list.length)]!

/** Any Action. The long names make changes reach over several pages of the database. */
async function change(core: Core): Promise<Change> {
  const groups = (await core.snapshot()).rows.modelGroups
  const name = `${crypto.randomUUID()} `.repeat(Math.ceil(Math.random() * 200))
  const chance = groups.length < 5 ? 0 : Math.random()
  const outcome =
    chance < 0.4 && groups.length < 20 ? await core.run(ACTOR, 'create_model_group', { name })
    : chance < 0.7 ? await core.run(ACTOR, 'change_model_group', { id: pick(groups).id, name })
    : await core.run(ACTOR, 'delete_model_group', { id: pick(groups).id })
  if (!outcome.ok) throw new Error(outcome.reason)
  return outcome.change
}

// Ends with the test, should that be stopped before it kills this process.
process.stdin.on('close', () => process.exit()).resume()

try {
  report({ kind: 'opening' })
  const core = await openCore(process.argv[2]!)
  const snapshot = await core.snapshot()
  const activity = await core.activity(snapshot.revision + 1)
  report({ kind: 'opened', snapshot, newest: activity[0] ?? null, entries: activity.length })
  for (;;) report({ kind: 'changed', change: await change(core) })
} catch (error) {
  report({ kind: 'failed', reason: error instanceof Error ? `${error.message} ${String(error.cause ?? '')}` : String(error) })
  process.exit(1)
}
