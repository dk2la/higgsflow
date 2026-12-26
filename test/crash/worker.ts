import { writeFileSync, writeSync } from 'node:fs'
import { openCore, type Core } from '../../src/core'
import type { Asked } from '../../src/core/run'
import { stepsOf, type Actor, type Change, type Snapshot } from '../../src/shared/changes'
import type { ActivityEntry } from '../../src/core/activity'

/** What the process that gets killed tells the test, one JSON object per line. */
export type Report =
  | { kind: 'opening' }
  | { kind: 'opened'; snapshot: Snapshot; activity: ActivityEntry[]; missing: string[] }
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

const uuid = () => crypto.randomUUID()
/** Long texts make changes reach over several pages of the database. */
const text = () => `${uuid()} `.repeat(Math.ceil(Math.random() * 200))
const place = () => ({ x: Math.random() * 1000, y: Math.random() * 1000 })

/** Beside the data folder, which has to stay empty until the core writes to it. Large enough for a kill to land in the copying. */
const picture = `${process.argv[2]}.png`

/** Any change, most of them to several rows. */
async function change(core: Core): Promise<Change> {
  const { rows: { projects, nodes, modelGroups }, steps } = await core.snapshot()
  const project = projects[0]
  const asked = (): Asked[] => {
    if (!project) return [{ action: 'create_project', input: { name: 'Crash test' } }]
    const chance = Math.random()
    if (chance < 0.1) return [{ action: 'create_model_group', input: { name: text() } }]
    if (chance < 0.2 && modelGroups.length > 5) return [{ action: 'delete_model_group', input: { id: pick(modelGroups).id } }]
    // Typing, which joins the entry before it if that is of the same field.
    if (chance < 0.35 && nodes.length) return [{ action: 'write_text', input: { id: nodes[0]!.id, text: text() } }]
    if (nodes.length < 6 || (chance < 0.6 && nodes.length < 40)) {
      const [from, to] = [uuid(), uuid()]
      return [
        { action: 'add_node', input: { id: from, projectId: project.id, kind: 'text', ...place() } },
        { action: 'write_text', input: { id: from, text: text() } },
        { action: 'add_node', input: { id: to, projectId: project.id, kind: 'image', ...place() } },
        { action: 'link', input: { from, to } },
      ]
    }
    const images = nodes.filter((node) => node.kind === 'image')
    if (chance < 0.7 && images.length) {
      const nodeId = pick(images).id
      return [{ action: 'add_picture', input: { nodeId, path: picture } }]
    }
    if (chance < 0.8) return [{ action: 'move_nodes', input: { nodes: nodes.map(({ id }) => ({ id, ...place() })) } }]
    // With their Links.
    return [{ action: 'delete_nodes', input: { ids: [...new Set([pick(nodes).id, pick(nodes).id, pick(nodes).id])] } }]
  }
  const scope = Math.random() < 0.7 && project ? project.id : null
  const { undo, redo } = stepsOf(steps, scope)
  const turn = Math.random()
  const outcome = redo && turn < 0.35 ? await core.redo(ACTOR, scope)
    : undo && turn < 0.5 ? await core.undo(ACTOR, scope)
    : await core.runTogether(ACTOR, asked())
  if (!outcome.ok) throw new Error(outcome.reason)
  return outcome.change
}

// Ends with the test, should that be stopped before it kills this process.
process.stdin.on('close', () => process.exit()).resume()

try {
  writeFileSync(picture, Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(2_000_000)]))
  report({ kind: 'opening' })
  const core = await openCore(process.argv[2]!)
  const snapshot = await core.snapshot()
  const missing = (await Promise.all(snapshot.rows.projects.map(({ id }) => core.missingFiles(id)))).flat()
  const activity = await core.activity(snapshot.revision + 1)
  report({ kind: 'opened', snapshot, activity, missing })
  for (;;) report({ kind: 'changed', change: await change(core) })
} catch (error) {
  report({ kind: 'failed', reason: error instanceof Error ? `${error.message} ${String(error.cause ?? '')}` : String(error) })
  process.exit(1)
}
