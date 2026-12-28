import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import type { ChatMessage } from '../../src/shared/chat'
import { importedFrom, macWithTrash } from './deleting'
import { newDataFolder, newProject, NOON, openTestCore, USER } from './helper'
import { next } from './undoing'

const film = { id: 'talk', projectId: 'example', program: 'claude', session: null } as const
/** A message with its answer, as the chat hands it over. */
const message = (id: string, text: string, more: Partial<ChatMessage> = {}): ChatMessage => ({
  id, text, nodes: [], sentAt: NOON, answer: [{ kind: 'text', text: `About ${text}` }], state: 'done', problem: null, until: null, notes: [], startsAnew: false, ...more,
})

it('keeps a conversation, with the name its program gave it, also after a restart', async () => {
  const folder = await newDataFolder()
  const core = await openTestCore(folder)
  const first = message('m1', 'A fox', {
    answer: [
      { kind: 'text', text: 'Лиса 🦊 with what no text of a database may hold: \0 \ud800' },
      { kind: 'action', id: 'toolu_1', name: 'rename_node', input: { id: 'n1', name: 'Fox' }, state: 'done' },
    ],
    notes: ['A note'],
  })
  const second = message('m2', 'At night', { state: 'failed', problem: 'At its limit.', until: NOON + 1, startsAnew: true })
  expect(await core.conversations.keep(film, first)).toBeNull()
  expect(await core.conversations.keep({ ...film, session: 'one' }, message('m2', 'At night', { answer: [], state: 'working' }))).toBeNull()
  // It goes on in its place.
  expect(await core.conversations.keep({ ...film, session: 'two' }, second)).toBeNull()
  const kept = { ...film, session: 'two', messages: [first, second] }
  expect(await core.conversations.read('talk')).toEqual(kept)
  await core.close()
  const again = await openTestCore(folder)
  expect(await again.conversations.read('talk')).toEqual(kept)
  expect(await again.conversations.read('another')).toBeNull()
})

it('lists the conversations of a Project by their first message, the one used last first', async () => {
  const core = await openTestCore()
  const other = { ...film, id: 'other', program: 'codex' } as const
  const { id: song } = await newProject(core, 'Song')
  for (const [conversation, id, text, sentAt] of [
    [film, 'm1', '  \n Two foxes\nin the snow', 1], [other, 'm2', 'A melody', 2], [film, 'm3', 'At night', 2], [{ ...film, id: 'elsewhere', projectId: song }, 'm4', 'Drums', 3],
  ] as const) await core.conversations.keep(conversation, message(id, text, { sentAt }))
  const list = () => core.conversations.list('example')
  expect(await list()).toEqual([
    { id: 'talk', program: 'claude', title: 'Two foxes', sentAt: 2, state: 'done' }, { id: 'other', program: 'codex', title: 'A melody', sentAt: 2, state: 'done' },
  ])
  await core.conversations.keep(other, message('m2', 'A melody', { sentAt: 4, state: 'working' }))
  expect((await list()).map(({ id, state }) => [id, state])).toEqual([['other', 'working'], ['talk', 'done']])
  await core.conversations.keep(film, message('m5', 'x'.repeat(5000), { sentAt: 5 }))
  await core.conversations.keep({ ...film, id: 'long' }, message('m6', 'x'.repeat(5000), { sentAt: 6 }))
  expect((await list())[0]!.title).toBe('x'.repeat(200))
  expect(await core.conversations.list('nowhere')).toEqual([])
})

it('ends an answer that was interrupted by a crash, and leaves the others as they are', async () => {
  const folder = await newDataFolder()
  const core = await openTestCore(folder)
  const action = { kind: 'action', id: 'toolu_1', name: 'generate', input: {} } as const
  await core.conversations.keep(film, message('m1', 'A fox', { state: 'stopped' }))
  await core.conversations.keep(film, message('m2', 'At night', { state: 'working', answer: [{ ...action, state: 'done' }, { ...action, state: 'running' }] }))
  await core.close()
  const again = await openTestCore(folder)
  expect((await again.conversations.read('talk'))!.messages).toEqual([
    message('m1', 'A fox', { state: 'stopped' }),
    message('m2', 'At night', { state: 'interrupted', answer: [{ ...action, state: 'done' }, { ...action, state: 'cut off' }] }),
  ])
})

it('leaves conversations out of the Activity, undo, what the window hears, and the Project file', async () => {
  const { core, trash } = await macWithTrash()
  const { id: projectId, add, act } = await newProject(core, 'Film')
  await add('text', 'Style', 'soft light')
  const [activity, steps, snapshot, heard] = [await core.activity(), await next(core, projectId), await core.snapshot(), vi.fn()]
  core.onChange(heard)
  const talk = { ...film, projectId }
  expect(await core.conversations.keep(talk, message('m1', 'Words nobody else may see'))).toBeNull()
  expect([await core.activity(), await next(core, projectId), await core.snapshot()]).toEqual([activity, steps, snapshot])
  expect(heard).not.toHaveBeenCalled()
  // Undoing takes back the Node and says nothing about what was said.
  expect(await core.undo(USER, projectId)).toMatchObject({ ok: true })
  expect((await core.conversations.read('talk'))!.messages).toHaveLength(1)

  // The export in the Trash is the one that a user can also ask for.
  await act('delete_project', { id: projectId })
  expect([await core.conversations.read('talk'), await core.conversations.list(projectId)]).toEqual([null, []])
  const file = join(trash, 'Film', 'Film.higgsflow')
  // Nothing in it is compressed.
  const content = await readFile(file, 'latin1')
  expect(content).toContain('"Film"')
  expect(content).not.toContain('nobody else')
  expect(await core.conversations.list((await importedFrom(core, file)).id)).toEqual([])
  // An Agent may have said something just then.
  expect(await core.conversations.keep(talk, message('m2', 'More'))).toBe('This Project no longer exists.')
  expect(await core.conversations.read('talk')).toBeNull()
})

it('says why a message was not saved', async () => {
  let free = 1e12
  const core = await openTestCore(undefined, { freeSpace: async () => free })
  free = 1000
  expect(await core.conversations.keep(film, message('m1', 'A fox'))).toMatch(/because the disk is almost full\. Free some space and try again\.$/)
  expect(await core.conversations.read('talk')).toBeNull()
})
