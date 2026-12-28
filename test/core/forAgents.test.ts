import { rename } from 'node:fs/promises'
import { expect, it } from 'vitest'
import { needAllowed } from '../../src/core/actions/action'
import { accepted, AGENT, ENOUGH, newProject, openTestCore, testGenerator, USER } from './helper'

it('lets no Agent spend Credits or delete a Project, alone or together with others', async () => {
  const fake = testGenerator()
  const core = await openTestCore(undefined, { generator: fake.generator, moveToTrash: (path) => rename(path, `${path} in the Trash`) })
  const film = await newProject(core)
  const anna = await film.add('image', 'Anna', 'red coat')
  await film.picture(anna, 'portrait.png')
  const before = [await core.snapshot(), await core.activity()]
  const generate = { action: 'generate', input: { id: anna, credits: ENOUGH } }

  const noCredits = 'An Agent cannot spend Credits by itself. Ask the user to do this in HiggsFlow.'
  expect(await core.run(AGENT, generate.action, generate.input)).toEqual({ ok: false, reason: noCredits })
  expect(await core.runTogether(AGENT, [{ action: 'rename_node', input: { id: anna, name: 'Hanna' } }, generate])).toMatchObject({ ok: false, reason: noCredits })
  expect(await core.run(AGENT, 'delete_project', { id: film.id })).toEqual({
    ok: false, reason: 'An Agent cannot delete a Project by itself. Ask the user to do this in HiggsFlow.',
  })
  expect([await core.snapshot(), await core.activity()]).toEqual(before)
  // Not even a price was asked for.
  expect([fake.asked, fake.sent]).toEqual([[], []])

  await accepted(core, generate.action, generate.input, USER)
  await accepted(core, 'delete_project', { id: film.id }, USER)
})

it('lets no Agent do what only the user may do', () => {
  // Asked of the rule itself as long as no Action is for the user only.
  expect(() => needAllowed(AGENT, { userOnly: true })).toThrow('Only the user can do this. Ask them to do it in HiggsFlow.')
  needAllowed(USER, { userOnly: true })
})
