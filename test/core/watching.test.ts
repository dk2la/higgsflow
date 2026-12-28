import { expect, it } from 'vitest'
import { shownEntry, type Core } from '../../src/core'
import { applyChange, changedProject, type Change, type Snapshot } from '../../src/shared/changes'
import { ask, stands } from './asking'
import { accepted, AGENT, newProject, NOON, openTestCore, testGenerator, USER } from './helper'
import { fullProject, undo } from './undoing'

/** What the window needs to show an Agent at work. */

/** What the core tells about changes, from now on. */
function hear(core: Core): Change[] {
  const heard: Change[] = []
  core.onChange((change) => heard.push(change))
  return heard
}

it('says of each change which Nodes it is about, and in which Project', async () => {
  const core = await openTestCore()
  const { film, text, anna, max, scene, portrait, second, link } = await fullProject(core)
  const heard = hear(core)
  const cases: [string, unknown, string[]][] = [
    ['write_text', { id: anna, text: 'blue coat' }, [anna]],
    ['move_nodes', { nodes: [{ id: anna, x: 1, y: 1 }, { id: max, x: 2, y: 2 }] }, [anna, max]],
    ['link', { from: text, to: max }, [max]],
    ['unlink', { ids: [link] }, [scene]],
    ['put_in_port', { nodeId: scene, resultId: second, port: 'start_image' }, [scene]],
    ['take_out_of_port', { nodeId: scene, resultId: portrait, port: 'end_image' }, [scene]],
    ['trash_result', { id: portrait }, [anna]],
    // What is gone cannot be shown, but Max got a text from it.
    ['delete_nodes', { ids: [text] }, [anna, max]],
    ['rename_project', { id: film.id, name: 'Short film' }, []],
  ]
  for (const [action, input, nodes] of cases) {
    await accepted(core, action, input, AGENT)
    const change = heard.at(-1)!
    expect([...change.nodeIds].sort(), action).toEqual([...nodes].sort())
    expect(change.actor).toEqual(AGENT)
    expect(changedProject(change), action).toBe(film.id)
  }
  await undo(core, film.id)
  await undo(core, film.id, AGENT)
  // The Text is back.
  expect(heard.at(-1)).toMatchObject({ actor: AGENT, nodeIds: [text] })
  await accepted(core, 'delete_model_group', { id: 'anime' }, AGENT)
  expect(heard.at(-1)!.nodeIds).toEqual([])
  expect(changedProject(heard.at(-1)!)).toBeNull()
})

it('says which Agent started a Run, for as long as that goes on', async () => {
  const higgsfield = testGenerator()
  const core = await openTestCore(undefined, { generator: higgsfield.generator })
  const film = await newProject(core)
  const [anna, max, eva] = [await film.add('image', 'Anna', 'red'), await film.add('image', 'Max', 'beard'), await film.add('image', 'Eva', 'hat')]
  let copy: Snapshot = await core.snapshot()
  core.onChange((change) => { copy = applyChange(copy, change)! })
  /** The user approves it, but the Agent is who did it. */
  const start = async (id: string, agent = AGENT) => {
    const approval = await ask(core, [['generate', { id, credits: 100 }]], agent)
    expect(await core.approve(USER, approval.id)).toEqual({ ok: true })
    return (stands(core, approval, agent)!.end as { results: { id: string }[] }).results[0]!.id
  }
  const [first, second] = [await start(anna), await start(max, { kind: 'agent', name: 'Codex' })]
  await accepted(core, 'generate', { id: eva, credits: 100 }, USER)
  await film.act('write_text', { id: anna, text: 'blue' })
  const both = { [first]: 'Claude Code', [second]: 'Codex' }
  // A window that followed all along knows it as well as one that opens now.
  await expect.poll(() => copy.startedBy).toEqual(both)
  expect((await core.snapshot()).startedBy).toEqual(both)

  await higgsfield.finish('Anna')
  await expect.poll(() => copy.startedBy).toEqual({ [second]: 'Codex' })
  await higgsfield.fail('Max')
  await expect.poll(() => copy.startedBy).toEqual({})
  expect((await core.snapshot()).startedBy).toEqual({})
})

it('gives the Activity of a Project page by page, with who undid what and the Nodes to show for it', async () => {
  const core = await openTestCore()
  const film = await newProject(core)
  await (await newProject(core, 'Another')).add('text', 'Elsewhere')
  const anna = await film.add('image', 'Anna')
  const max = await film.add('image', 'Max')
  await accepted(core, 'rename_node', { id: anna, name: 'Hanna' }, AGENT)
  await accepted(core, 'delete_nodes', { ids: [max] }, AGENT)
  await undo(core, film.id)
  const page = async (limit: number, before?: number) => (await core.activityOf(film.id, limit, before)).map(shownEntry)

  const newest = await page(2)
  expect(newest).toEqual([
    { id: expect.any(Number) as number, projectId: film.id, at: NOON, actor: AGENT, summary: 'delete Max', state: 'undone', turns: [{ what: 'undone', actor: USER, at: NOON }], nodeIds: [max], undoable: false },
    { id: expect.any(Number) as number, projectId: film.id, at: NOON, actor: AGENT, summary: 'rename Anna', state: 'done', turns: [], nodeIds: [anna], undoable: true },
  ])
  // Something is done before the next page is asked for.
  await film.add('image', 'Eva')
  expect((await page(2, newest[1]!.id)).map(({ summary, nodeIds }) => [summary, nodeIds])).toEqual([['add Max', [max]], ['add Anna', [anna]]])
  expect((await page(9, newest[1]!.id)).map(({ summary }) => summary)).toEqual(['add Max', 'add Anna', 'create Film'])
  expect((await page(2)).map(({ summary, state }) => [summary, state])).toEqual([['add Eva', 'done'], ['delete Max', 'replaced']])

  await accepted(core, 'delete_model_group', { id: 'anime' }, AGENT)
  expect((await core.activityOf(null, 9)).map(({ summary }) => summary)).toEqual([expect.stringMatching(/^delete /)])
})
