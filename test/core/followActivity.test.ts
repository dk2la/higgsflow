import { expect, it } from 'vitest'
import { followActivity, type ActivityList } from '../../src/renderer/src/followActivity'
import { shownEntry, type Core } from '../../src/core'
import { ACTIVITY_PAGE } from '../../src/shared/changes'
import { accepted, AGENT, newProject, openTestCore } from './helper'
import { redo, undo } from './undoing'

/** What the Activity panel shows of a real core. */
function openPanel(core: Core, projectId: string | null) {
  let shown: ActivityList | undefined
  const state = { reads: 0, broken: false }
  const panel = followActivity(
    {
      async activity(id, before) {
        state.reads++
        if (state.broken) throw new Error('no')
        return (await core.activityOf(id, ACTIVITY_PAGE, before)).map(shownEntry)
      },
      onChange: core.onChange,
    },
    projectId, (list) => { shown = list },
  )
  return { ...panel, state, list: () => shown, said: () => shown?.entries.map(({ summary }) => summary) }
}

it('shows what is done from now on, with what is undone, redone and added to', async () => {
  const core = await openTestCore()
  const film = await newProject(core)
  const other = await newProject(core, 'Another')
  const panel = openPanel(core, film.id)
  await expect.poll(panel.said).toEqual(['create Film'])
  expect(panel.list()).toMatchObject({ isAll: true, failed: false })
  const anna = await film.add('image', 'Anna')
  await expect.poll(panel.said).toEqual(['add Anna', 'create Film'])
  await accepted(core, 'rename_node', { id: anna, name: 'Hann' }, AGENT)
  await accepted(core, 'rename_node', { id: anna, name: 'Hanna' }, AGENT)
  await expect.poll(panel.said).toEqual(['rename Anna', 'add Anna', 'create Film'])
  await undo(core, film.id)
  await expect.poll(() => panel.list()!.entries[0]!.state).toBe('undone')
  await redo(core, film.id, AGENT)
  await expect.poll(() => panel.list()!.entries[0]!.turns.map(({ what, actor }) => [what, actor.kind])).toEqual([['undone', 'user'], ['redone', 'agent']])
  // Typed, and typed back.
  await accepted(core, 'rename_node', { id: anna, name: 'Eva' })
  await expect.poll(panel.said).toHaveLength(4)
  await accepted(core, 'rename_node', { id: anna, name: 'Hanna' })
  await expect.poll(panel.said).toEqual(['rename Anna', 'add Anna', 'create Film'])

  // What happens elsewhere is not worth reading it again.
  const { reads } = panel.state
  await other.add('text', 'Elsewhere')
  await accepted(core, 'delete_model_group', { id: 'anime' })
  await film.add('text', 'Last')
  await expect.poll(panel.said).toHaveLength(4)
  expect(panel.state.reads).toBe(reads + 1)
  panel.stop()
  await film.add('text', 'Unseen')
  expect(panel.state.reads).toBe(reads + 1)
})

it('reads older entries when asked, and keeps what was read while more is done', async () => {
  const core = await openTestCore()
  const film = await newProject(core)
  const id = await film.add('image', 'Anna')
  const more = 5
  for (let done = 2; done < ACTIVITY_PAGE + more; done++) await film.act('change_variants', { id, variants: 1 + (done % 2) }).then(() => film.act('move_nodes', { nodes: [{ id, x: done, y: 0 }] }))
  const all = (await core.activityOf(film.id, 1000)).map((entry) => entry.id)
  const ids = () => panel.list()?.entries.map((entry) => entry.id)
  const panel = openPanel(core, film.id)
  await expect.poll(ids).toEqual(all.slice(0, ACTIVITY_PAGE))
  expect(panel.list()!.isAll).toBe(false)
  panel.more()
  await expect.poll(ids).toEqual(all.slice(0, 2 * ACTIVITY_PAGE))
  await film.add('text', 'New')
  await expect.poll(() => panel.said()![0]).toBe('add New')
  // The oldest one that was shown is still there, and no page was added by itself.
  expect(ids()!.slice(1)).toEqual(all.slice(0, 2 * ACTIVITY_PAGE))
  panel.more()
  await expect.poll(() => panel.list()!.isAll).toBe(true)
  expect(ids()!.slice(1)).toEqual(all)

  panel.state.broken = true
  await film.add('text', 'Missed')
  await expect.poll(() => panel.list()!.failed).toBe(true)
  expect(ids()!.slice(1)).toEqual(all)
  panel.state.broken = false
  await film.add('text', 'Newest')
  await expect.poll(() => panel.said()!.slice(0, 3)).toEqual(['add Newest', 'add Missed', 'add New'])
  expect(panel.list()!.failed).toBe(false)
})
