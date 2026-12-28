import { expect, it } from 'vitest'
import type { Core } from '../../src/core'
import type { Actor } from '../../src/shared/changes'
import { accepted, NOON, openTestCore, USER } from '../core/helper'
import { undo, redo } from '../core/undoing'
import { enter, openTestServer, sharedCore, startIn } from './helper'

/** What an answer may take: see largeBoard.test.ts. */
const MOST_BYTES = 30_000
const shared = sharedCore({ now: () => NOON })

interface Entry { step: number; at: string; by: unknown; did: string; state: string; nodes?: { id: string; name: string }[]; turns?: unknown[] }
interface Page { project: unknown; undoNext?: number; redoNext?: number; changes: Entry[]; more?: string }

/** Two Agents, each under the name the user gave it, and the user. */
async function withTwoAgents(core: Core, name: string) {
  const started = await startIn(core, name)
  const server = await openTestServer(core)
  const other = await enter(server, (await server.connect('Claude Code')).secret)
  const codex: Actor = { kind: 'agent', name: 'Codex' }
  return { ...started, codex, claude: { kind: 'agent', name: 'Claude Code' } as Actor, other }
}

it('shows what was done and by whom, and what the user undid', async () => {
  const { core, film, agent, other, codex, claude } = await withTwoAgents(shared(), 'Film')
  const { id: anna } = await accepted<{ id: string }>(core, 'add_node', { projectId: film.id, kind: 'image', name: 'Anna', x: 0, y: 0 }, codex)
  const { id: max } = await accepted<{ id: string }>(core, 'add_node', { projectId: film.id, kind: 'image', name: 'Max', x: 0, y: 0 }, claude)
  await film.act('write_text', { id: anna, text: 'red coat' })
  await accepted(core, 'change_variants', { id: anna, variants: 3 }, codex)
  await film.act('delete_nodes', { ids: [max] })
  await undo(core, film.id)
  await redo(core, film.id, claude)
  await undo(core, film.id)
  await undo(core, film.id)

  const page = await agent.read<Page>('read_activity')
  const at = new Date(NOON).toISOString()
  const [deleted, variants, wrote] = page.changes.map(({ step }) => step)
  expect(page).toEqual({
    project: { id: film.id, name: 'Film', open: true }, undoNext: wrote, redoNext: variants,
    changes: [
      {
        step: deleted, at, by: 'the user', did: 'delete Max', state: 'undone', nodes: [{ id: max, name: 'Max' }],
        turns: [{ what: 'undone', by: 'the user', at }, { what: 'redone', by: { agent: 'Claude Code' }, at }, { what: 'undone', by: 'the user', at }],
      },
      { step: variants, at, by: 'you', did: 'change the variants of Anna', state: 'undone', nodes: [{ id: anna, name: 'Anna' }], turns: [{ what: 'undone', by: 'the user', at }] },
      { step: wrote, at, by: 'the user', did: 'change the text of Anna', state: 'done', nodes: [{ id: anna, name: 'Anna' }] },
      { step: expect.any(Number), at, by: { agent: 'Claude Code' }, did: 'add Max', state: 'done', nodes: [{ id: max, name: 'Max' }] },
      { step: expect.any(Number), at, by: 'you', did: 'add Anna', state: 'done', nodes: [{ id: anna, name: 'Anna' }] },
      { step: expect.any(Number), at, by: 'the user', did: 'create Film', state: 'done' },
    ],
  })
  // The same, seen by the other one.
  expect((await other.read<Page>('read_activity', { projectId: film.id })).changes[3]).toMatchObject({ by: 'you', did: 'add Max' })

  // What was undone cannot come back after something new. A Node that is gone keeps the name it had.
  await film.act('delete_nodes', { ids: [anna] })
  const after = await agent.read<Page>('read_activity')
  expect(after).not.toHaveProperty('redoNext')
  expect(after.changes.slice(0, 2)).toMatchObject([
    { did: 'delete Anna', state: 'done', nodes: [{ id: anna, name: 'Anna', deleted: true }] }, { step: deleted, state: 'undone, and cannot be redone' },
  ])
})

it('names the steps as undo and redo take them', async () => {
  const { film, agent } = await startIn(shared(), 'Steps')
  await agent.read('add_node', { projectId: film.id, kind: 'text', name: 'Style', x: 0, y: 0 })
  const { undoNext, changes } = await agent.read<Page>('read_activity')
  expect(changes[0]).toMatchObject({ step: undoNext, by: 'you', did: 'add Style', state: 'done' })
  await agent.read('undo', { step: undoNext })
  const { redoNext, changes: undone } = await agent.read<Page>('read_activity')
  expect(redoNext).toBe(undoNext)
  expect(undone[0]).toMatchObject({ step: undoNext, state: 'undone', turns: [{ what: 'undone', by: 'you' }] })
  await agent.read('redo', { step: redoNext })
  expect((await film.board()).nodes.map(({ name }) => name)).toEqual(['Style'])
})

it('names the Nodes whose Links, Ports or Results changed', async () => {
  const { film, agent } = await startIn(shared(), 'Around')
  const anna = await film.add('image', 'Anna')
  const scene = await film.add('video', 'Scene', '', 'kling3_0')
  const { id: link } = await film.act('link', { from: anna, to: scene, port: 'start_image' })
  const portrait = await film.picture(anna, 'portrait.png')
  await film.act('put_in_port', { nodeId: scene, resultId: portrait, port: 'end_image' })
  await film.act('unlink', { ids: [link] })
  expect((await agent.read<Page>('read_activity')).changes.slice(0, 4).map(({ did, nodes }) => [did, nodes?.map(({ name }) => name)])).toEqual([
    ['unlink Anna from Scene', ['Scene']], ['put portrait.png into last frame of Scene', ['Scene']], ['add portrait.png to Anna', ['Anna']], ['link Anna to Scene', ['Scene']],
  ])
})

it('gives all of a long Activity page by page, also when something is done between two pages', async () => {
  const { core, film, agent } = await startIn(await openTestCore(), 'Wild'.repeat(5000))
  const wild = '\u0001ж漢🎬"\n'.repeat(500)
  const ids = Array.from({ length: 60 }, () => crypto.randomUUID())
  for (const id of ids) await film.act('add_node', { id, projectId: film.id, kind: 'image', name: wild, x: 0, y: 0 })
  await film.act('delete_nodes', { ids })
  // More than are read at once.
  for (const id of Array.from({ length: 70 }, () => crypto.randomUUID())) await film.act('add_node', { id, projectId: film.id, kind: 'text', x: 0, y: 0 })
  for (let times = 0; times < 30; times++) { await undo(core, film.id); await redo(core, film.id) }

  const steps: number[] = []
  let pages = 0
  for (let before: number | undefined, more = true; more; pages++) {
    const { text } = await agent.textOf('read_activity', before === undefined ? {} : { before })
    expect(Buffer.byteLength(text)).toBeLessThanOrEqual(MOST_BYTES)
    const page = JSON.parse(text) as Page
    steps.push(...page.changes.map(({ step }) => step))
    before = Number(/before (\d+)/.exec(page.more ?? '')?.[1])
    more = page.more !== undefined
    if (!pages) await film.act('add_node', { projectId: film.id, kind: 'text', x: 0, y: 0 })
  }
  expect(pages).toBeGreaterThan(1)
  // Creating the Project is one, and what was done meanwhile is not among them.
  expect(steps).toHaveLength(132)
  expect(steps).toEqual((await core.activity(200)).map(({ id }) => id).slice(1))
})

it('shows the changes to Model groups by themselves, and refuses a Project that is gone', async () => {
  const { core, agent } = await startIn(shared(), 'Groups')
  const { id } = await accepted<{ id: string }>(core, 'create_model_group', { name: 'Clips' }, USER)
  const page = await agent.read<Page>('read_activity', { projectId: null })
  expect(page).toEqual({ project: null, undoNext: page.changes[0]!.step, changes: [{ step: expect.any(Number), at: expect.any(String), by: 'the user', did: 'create Clips', state: 'done', modelGroups: [{ id, name: 'Clips' }] }] })
  expect(await agent.refused('read_activity', { projectId: 'gone' })).toBe('This Project no longer exists.')
})
