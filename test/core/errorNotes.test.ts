import { join } from 'node:path'
import { expect, it, onTestFinished, vi } from 'vitest'
import { keepErrorNotes, type ErrorNote } from '../../src/shared/errorNotes'
import { accepted, emptyFolder, newProject, openTestCore, refused, testGenerator } from './helper'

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
  await film.act('generate', { id: await film.add('image', 'Max', 'A cat') })
  fail('Max')
  await expect.poll(() => notes.length).toBe(2)
  expect(notes[1]).toMatch(/^A Result did not arrive\n {2}Error\n/)

  expect(notes.join('\n')).not.toMatch(/Anna|tram|Max|cat|gone|\/var|\/Users/)
})
