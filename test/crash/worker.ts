import { readFileSync, writeFileSync, writeSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { openCore, type Core, type Generator } from '../../src/core'
import type { Asked } from '../../src/core/run'
import { higgsfieldCli } from '../../src/main/higgsfield'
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

const ACTOR: Actor = { kind: 'user' }
const pick = <T>(list: T[]): T => list[Math.floor(Math.random() * list.length)]!

const uuid = () => crypto.randomUUID()
/** Long texts make changes reach over several pages of the database. */
const text = () => `${uuid()} `.repeat(Math.ceil(Math.random() * 200))
const place = () => ({ x: Math.random() * 1000, y: Math.random() * 1000 })

/** Beside the data folder, which has to stay empty until the core writes to it. Large enough for a kill to land in the copying. */
const picture = `${process.argv[2]}.png`

/** Follows again what was accepted before the kill, but only when the test knows how the data was opened. */
let isOpen = () => {}
const opened = new Promise<void>((resolve) => { isOpen = resolve })

/** Results arrive at any moment between the other changes. */
const pretending: Generator = {
  price: async () => ({ credits: 2 }),
  async send() {
    await wait(Math.random() * 20)
    return { id: uuid() }
  },
  async follow() {
    await opened
    await wait(Math.random() * 100)
    return { src: `data:image/png,${text()}`, seed: 1 }
  },
}

/** Given for the test that counts what is sent: the folder with the stand-in for Higgsfield's CLI. */
const standIn = process.argv[3]
/** What the app has for Higgsfield, with the stand-in. */
function sending(folder: string): { generator: Generator; fetch: typeof fetch } {
  const cli = higgsfieldCli({ toStart: async () => ({ file: join(folder, 'higgsfield'), env: process.env }) }, undefined, undefined, { firstPause: 50 })
  return {
    generator: {
      price: cli.price, workspace: cli.workspace, upload: cli.upload, send: cli.send,
      async follow(...job) {
        await opened
        return cli.follow(...job)
      },
    },
    fetch: async () => new Response(readFileSync(join(folder, 'files', 'fox.png'))),
  }
}

/** A picture of the user's own for a Node to be made from: one that is there already, also from before a kill, or a new one. */
async function ownPicture(core: Core, nodeId: string): Promise<Asked> {
  const own = (await core.snapshot()).rows.results.filter(({ origin, modelName }) => origin === 'file' && modelName === null)
  if (own.length && Math.random() < 0.6) return { action: 'put_in_port', input: { nodeId, resultId: pick(own).id } }
  const path = `${process.argv[2]}-own.png`
  writeFileSync(path, Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.from(uuid())]))
  return { action: 'add_file', input: { nodeId, port: 'image_references', path } }
}

/**
 * Generates on a Node that never did, with a text of its own, and half of the time from a picture that has to be uploaded. There are
 * always some Jobs waiting, but not more and more.
 */
async function generateOnce(core: Core): Promise<void> {
  const { rows } = await core.snapshot()
  if (rows.jobs.filter(({ state }) => state === 'waiting').length > 6) return void (await wait(20))
  const projectId = rows.projects[0]!.id
  const id = uuid()
  const withPicture = Math.random() < 0.5
  const outcome = await core.runTogether(ACTOR, [
    { action: 'add_node', input: { id, projectId, kind: 'image', ...place() } },
    { action: 'choose_model', input: { id, modelId: withPicture ? 'gpt_image_2_5' : 'z_image' } },
    { action: 'write_text', input: { id, text: `fox ${id}` } },
    { action: 'change_variants', input: { id, variants: pick([1, 2, 3]) } },
  ])
  const picture = outcome.ok && withPicture ? await ownPicture(core, id) : null
  const ready = picture ? await core.run(ACTOR, picture.action, picture.input) : outcome
  const begun = ready.ok ? await core.run(ACTOR, 'generate', { id, credits: 100 }) : ready
  if (!begun.ok) throw new Error(begun.reason)
}

/** The Node whose text was changed last, if nothing else was asked for since. */
let typedIn: string | undefined

/** Any change, most of them to several rows. Results that arrive are changes of their own. */
async function change(core: Core): Promise<void> {
  const { rows: { projects, nodes, links, runs, modelGroups }, steps } = await core.snapshot()
  const project = projects[0]
  const asked = (): Asked[] => {
    if (!project) return [{ action: 'create_project', input: { name: 'Crash test' } }]
    const chance = Math.random()
    if (chance < 0.1) return [{ action: 'create_model_group', input: { name: text() } }]
    if (chance < 0.2 && modelGroups.length > 5) return [{ action: 'delete_model_group', input: { id: pick(modelGroups).id } }]
    if (chance < 0.24 && nodes.length) return [{ action: 'write_text', input: { id: pick(nodes).id, text: text() } }]
    // An Image Node with a linked text has a prompt, and nothing else it needs.
    const ready = nodes.filter(({ id, kind }) =>
      kind === 'image' && links.some((link) => link.to === id) && !runs.some((run) => run.nodeId === id && run.state === 'running'))
    if (chance < 0.5 && ready.length) {
      const { id } = pick(ready)
      const generate = { action: 'generate', input: { id, credits: 100 } }
      // Undo takes back the variants and leaves the Run alone.
      return Math.random() < 0.5 ? [generate] : [{ action: 'change_variants', input: { id, variants: pick([1, 2, 3]) } }, generate]
    }
    if (nodes.length < 6 || (chance < 0.68 && nodes.length < 40)) {
      const [from, to] = [uuid(), uuid()]
      return [
        { action: 'add_node', input: { id: from, projectId: project.id, kind: 'text', ...place() } },
        { action: 'write_text', input: { id: from, text: text() } },
        { action: 'add_node', input: { id: to, projectId: project.id, kind: 'image', ...place() } },
        { action: 'change_variants', input: { id: to, variants: pick([1, 2, 3]) } },
        { action: 'link', input: { from, to } },
      ]
    }
    const images = nodes.filter((node) => node.kind === 'image')
    if (chance < 0.76 && images.length) {
      const nodeId = pick(images).id
      return [{ action: 'add_file', input: { nodeId, path: picture } }]
    }
    if (chance < 0.86) return [{ action: 'move_nodes', input: { nodes: nodes.map(({ id }) => ({ id, ...place() })) } }]
    // With their Links.
    return [{ action: 'delete_nodes', input: { ids: [...new Set([pick(nodes).id, pick(nodes).id, pick(nodes).id])] } }]
  }
  const scope = Math.random() < 0.7 && project ? project.id : null
  const { undo, redo } = stepsOf(steps, scope)
  const turn = Math.random()
  const act = () => {
    // Going on typing joins the entry before.
    const actions = typedIn && Math.random() < 0.6 ? [{ action: 'write_text', input: { id: typedIn, text: text() } }] : asked()
    const [first] = actions
    typedIn = first?.action === 'write_text' ? (first.input as { id: string }).id : undefined
    return core.runTogether(ACTOR, actions)
  }
  const turning = redo && turn < 0.35 ? core.redo(ACTOR, scope) : undo && turn < 0.5 ? core.undo(ACTOR, scope) : null
  if (turning) typedIn = undefined
  const outcome = await (turning ?? act())
  if (!outcome.ok) throw new Error(outcome.reason)
}

// Ends with the test, should that be stopped before it kills this process.
process.stdin.on('close', () => process.exit()).resume()

try {
  writeFileSync(picture, Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(2_000_000)]))
  report({ kind: 'opening' })
  const core = await openCore(process.argv[2]!, standIn ? sending(standIn) : { generator: pretending })
  const snapshot = await core.snapshot()
  const missing = (await Promise.all(snapshot.rows.projects.map(({ id }) => core.missingFiles(id)))).flat().map(({ resultId }) => resultId)
  const activity = await core.activity(snapshot.revision + 1)
  report({ kind: 'opened', snapshot, activity, missing })
  core.onChange((change) => report({ kind: 'changed', change }))
  isOpen()
  for (;;) await (standIn ? generateOnce(core) : change(core))
} catch (error) {
  report({ kind: 'failed', reason: error instanceof Error ? `${error.message} ${String(error.cause ?? '')}` : String(error) })
  process.exit(1)
}
