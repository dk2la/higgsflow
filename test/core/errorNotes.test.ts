import { join } from 'node:path'
import { expect, it, onTestFinished, vi } from 'vitest'
import { keepErrorNotes, type ErrorNote } from '../../src/shared/errorNotes'
import { accepted, emptyFolder, newProject, openTestCore, refused, testGenerator, USER } from './helper'

function noted() {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const notes: ErrorNote[] = []
  keepErrorNotes([`${process.cwd()}/`], (note) => notes.push(note))
  onTestFinished(() => { keepErrorNotes([], () => {}); vi.restoreAllMocks() })
  return notes
}

it('notes what could not be done and why, but nothing the user was told or wrote', async () => {
  const notes = noted()
  const { generator, fail } = testGenerator()
  const core = await openTestCore(undefined, { generator })
  // The user did something wrong, not the app.
  await refused(core, 'rename_project', { id: 'gone', name: 'Anna misses the tram' })
  await refused(core, 'no_such_action', {})
  expect(notes).toEqual([])

  await accepted(core, 'rename_project', { id: 'example', name: 'Anna misses the tram' })
  await refused(core, 'export_project', { id: 'example', path: join(await emptyFolder(), 'gone', 'Anna.higgsflow') })
  expect(notes).toHaveLength(1)
  expect(notes[0]).toMatch(/^An Action was not done\n {2}action: export_project\n {2}Refusal\n {4}at (.+\n)+ {2}because of Error, code ENOENT/)

  const film = await newProject(core)
  const [node, path] = [await film.add('image', 'Anna'), join(await emptyFolder(), 'Anna.png')]
  const outcome = await core.runTogether(USER, [
    { action: 'rename_node', input: { id: node, name: 'Tram' } }, { action: 'add_file', input: { nodeId: node, path } },
  ])
  expect(outcome).toMatchObject({ ok: false, refusedAt: 1 })
  // The one that failed, not the first.
  expect(notes[1]).toMatch(/^An Action was not done\n {2}action: add_file\n/)

  await film.generate(await film.add('image', 'Max', 'A cat'))
  await fail('Max')
  await expect.poll(() => notes.length).toBe(3)
  expect(notes[2]).toMatch(/^A Result did not arrive\n {2}Error\n/)

  expect(notes.join('\n')).not.toMatch(/Anna|[Tt]ram|Max|cat|gone|\/var|\/Users/)
})
