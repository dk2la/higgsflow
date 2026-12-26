import { expect, it, vi } from 'vitest'
import { follow } from '../../src/renderer/src/follow'
import type { Change, Snapshot } from '../../src/shared/changes'
import { accepted, AGENT, openTestCore } from './helper'

/** A window's copy of a real core, over a connection that can lose changes. */
async function openWindow() {
  const core = await openTestCore()
  let losing = false
  let snapshots = 0
  let shown: Snapshot | undefined
  const failed = vi.fn()
  const follower = follow(
    { snapshot: () => { snapshots++; return core.snapshot() }, onChange: (listener) => core.onChange((change) => { if (!losing) listener(change) }) },
    (snapshot) => { shown = snapshot },
    failed,
  )
  return {
    core, follower, failed,
    lose: (on: boolean) => { losing = on },
    names: () => shown?.rows.modelGroups.map((group) => group.name),
    snapshots: () => snapshots,
    upToDate: async () => { const now = await core.snapshot(); await expect.poll(() => shown).toEqual(now) },
  }
}

it('follows what others change without asking for everything again', async () => {
  const window = await openWindow()
  await window.upToDate()
  const { id } = await accepted<{ id: string }>(window.core, 'create_model_group', { name: 'Clips' }, AGENT)
  await accepted(window.core, 'change_model_group', { id: 'anime', name: 'Anime' }, AGENT)
  await accepted(window.core, 'delete_model_group', { id: 'images' }, AGENT)
  expect(window.names()).toEqual(['Anime', 'Video gens', 'Music and voice', '3D', 'Clips'])
  await accepted(window.core, 'delete_model_group', { id }, AGENT)
  await window.upToDate()
  expect(window.snapshots()).toBe(1)
})

it('takes a new snapshot when it missed a change', async () => {
  const window = await openWindow()
  await window.upToDate()
  window.lose(true)
  await accepted(window.core, 'create_model_group', { name: 'Missed' })
  window.lose(false)
  expect(window.names()).not.toContain('Missed')
  await accepted(window.core, 'create_model_group', { name: 'Seen' })
  await expect.poll(window.names).toContain('Missed')
  await window.upToDate()
  expect(window.snapshots()).toBe(2)
})

it('misses nothing that happens while a snapshot is on its way', async () => {
  const window = await openWindow()
  await Promise.all(['One', 'Two', 'Three'].map((name) => accepted(window.core, 'create_model_group', { name })))
  await window.upToDate()
  expect(window.names()!.slice(-3)).toEqual(['One', 'Two', 'Three'])
})

it('takes a change twice without harm, as the answer to an Action and as news', async () => {
  const window = await openWindow()
  await window.upToDate()
  const outcome = await window.core.run({ kind: 'user' }, 'create_model_group', { name: 'Clips' })
  if (outcome.ok) window.follower.take(outcome.change)
  await window.upToDate()
  expect(window.snapshots()).toBe(1)
})

it('reports a snapshot it could not get, and tries again with the next change', async () => {
  const core = await openTestCore()
  let broken = true
  let shown: Snapshot | undefined
  const failed = vi.fn()
  let hear: (change: Change) => void = () => {}
  core.onChange((change) => hear(change))
  follow(
    { snapshot: async () => { if (broken) throw new Error('no'); return core.snapshot() }, onChange: (listener) => { hear = listener; return () => {} } },
    (snapshot) => { shown = snapshot }, failed,
  )
  await expect.poll(() => failed.mock.calls.length).toBe(1)
  broken = false
  await accepted(core, 'create_model_group', { name: 'Clips' })
  await expect.poll(() => shown?.revision).toBe(1)
})
