import { join } from 'node:path'
import { beforeEach, expect, it } from 'vitest'
import { Refusal, type Core } from '../../src/core'
import { askedInTrash } from '../../src/shared/runs'
import { sharedCore } from '../agents/helper'
import { left, waits } from './asking'
import { AGENT, emptyFolder, newDataFolder, newProject, openTestCore, refused, testGenerator, USER } from './helper'
import { redo, undo } from './undoing'
import { generateUnclear, unclearNode } from './unclearNode'

const fake = testGenerator()
const shared = sharedCore({ generator: fake.generator })
/** What was sent and followed before this test. */
let [sent, followed] = [0, 0]
beforeEach(() => { [sent, followed] = [fake.sent.length, fake.followed.length] })
const newlySent = () => fake.sent.length - sent

async function unclear(variants = 1) {
  const core = shared()
  return { core, ...(await unclearNode(core, fake, { variants })) }
}

it('brings the Result of a Job the user took, like that of any other, and sends nothing', async () => {
  const { core, film, answer, rows, states, used } = await unclear()
  expect(await used()).toBe(2)
  await answer('theirs-1')
  expect(await rows()).toMatchObject({ runs: [{ state: 'running' }], jobs: [{ state: 'accepted', higgsfieldId: 'theirs-1', reason: null }] })
  await fake.finish('Anna')
  await expect.poll(() => film.results()).toEqual(['Anna: new'])
  const { runs, jobs } = await rows()
  expect((await film.board()).results).toMatchObject([{ runId: runs[0]!.id, jobId: jobs[0]!.id, prompt: 'red coat', credits: 2 }])
  expect(await states()).toEqual(['done', 'arrived'])
  expect(await used()).toBe(2)
  expect(newlySent()).toBe(1)
  expect(fake.followed.slice(followed)).toEqual([{ job: 'theirs-1', name: 'Anna' }])
  expect((await core.activityOf(film.id, 2)).map(({ actions, actor, summary }) => [actions, actor, summary])).toEqual([
    [['receive_result'], USER, 'receive a Result of Anna'], [['answer_unclear_job'], USER, 'take a Job from Higgsfield for Anna'],
  ])
})

it('brings one Result when a Job is taken twice, or in two windows at once', async () => {
  const { core, film, jobs: [id], states } = await unclear()
  const input = { id, higgsfieldId: 'theirs-2' }
  const both = await Promise.all([core.run(USER, 'answer_unclear_job', input), core.run(USER, 'answer_unclear_job', input)])
  expect(both.map(({ ok }) => ok)).toEqual([true, true])
  expect(await refused(core, 'answer_unclear_job', { id, higgsfieldId: 'another' })).toBe('It is known by now what became of this result.')
  expect(await refused(core, 'answer_unclear_job', { id, higgsfieldId: null })).toBe('It is known by now what became of this result.')
  await fake.finish('Anna')
  await expect.poll(() => states()).toEqual(['done', 'arrived'])
  await film.act('answer_unclear_job', { id: id!, higgsfieldId: 'theirs-2' })
  expect(await film.results()).toEqual(['Anna: new'])
  expect(fake.followed).toHaveLength(followed + 1)
  expect((await core.activityOf(film.id, 20)).filter(({ actions }) => actions.includes('answer_unclear_job'))).toHaveLength(1)
})

it('takes the user’s word that none is theirs: nothing comes, the Credits count, and the Node can generate again', async () => {
  const { core, film, anna, answer, rows, states, used } = await unclear()
  await answer(null)
  expect(await states()).toEqual(['failed', 'unrecognised'])
  expect((await rows()).jobs).toMatchObject([{ higgsfieldId: null, sentAt: expect.any(Number), reason: 'Not recognised on Higgsfield.' }])
  expect(await used()).toBe(2)
  expect(newlySent()).toBe(1)
  expect(await core.activityOf(film.id, 1)).toMatchObject([{ summary: 'say that no Job on Higgsfield was for Anna' }])
  // An older version can read the file too.
  const path = join(await emptyFolder(), 'Film.higgsflow')
  await film.act('export_project', { id: film.id, path })
  const { id } = await film.act('import_project', { path })
  const imported = (await core.snapshot()).rows
  expect(imported.jobs.filter(({ projectId }) => projectId === id)).toMatchObject([{ state: 'failed', sentAt: expect.any(Number) }])
  await film.generate(anna)
  await fake.finish('Anna')
  await expect.poll(() => film.results()).toEqual(['Anna: new'])
})

it('refuses one that belongs to another Result by now, and one that may be of a Job that is just being sent', async () => {
  const { core, film, jobs: [id], rows, states } = await unclear()
  const max = await film.add('image', 'Max', 'beard')
  let accept = (_id: string) => {}
  const take = fake.answers.send
  fake.answers.send = () => new Promise((resolve) => { accept = resolve })
  await film.generate(max)
  await expect.poll(newlySent).toBe(2)
  // Higgsfield can list it before it has answered.
  expect(await refused(core, 'answer_unclear_job', { id, higgsfieldId: 'of-Max' })).toBe('HiggsFlow is sending something to the same Model at this moment, and this could be it. Look again in a moment.')
  accept('of-Max')
  fake.answers.send = take
  await expect.poll(async () => (await rows()).jobs.at(-1)).toMatchObject({ state: 'accepted' })
  expect(await refused(core, 'answer_unclear_job', { id, higgsfieldId: 'of-Max' })).toBe('This belongs to another result by now. Look again.')
  expect(await refused(core, 'answer_unclear_job', { id: 'gone', higgsfieldId: null })).toBe('This Job no longer exists.')
  // It becomes an argument for a program.
  for (const wrong of ['--help', '', '@file', 'two words']) expect(await refused(core, 'answer_unclear_job', { id, higgsfieldId: wrong })).toBe('This is no id of a Job on Higgsfield.')
  expect(await states()).toEqual(['failed', 'running', 'unclear', 'accepted'])
  await fake.finish('Max')
})

it('settles each of several for itself, while others still arrive and also afterwards', async () => {
  const { film, anna, jobs, answer, rows, states } = await unclear(3)
  await answer('one')
  await answer(null, jobs[1])
  expect(await states()).toEqual(['running', 'accepted', 'unrecognised', 'unclear'])
  await fake.finish('Anna')
  await expect.poll(() => states()).toEqual(['failed', 'arrived', 'unrecognised', 'unclear'])
  // Another Run of the Node is no reason to wait.
  await film.generate(anna)
  await answer('three', jobs[2])
  expect((await rows()).runs.map(({ state }) => state)).toEqual(['running', 'running'])
  for (let left = 4; left > 0; left--) await fake.finish('Anna')
  await expect.poll(() => film.results()).toHaveLength(5)
  expect((await rows()).runs.map(({ state }) => state)).toEqual(['failed', 'done'])
  expect(newlySent()).toBe(6)
})

it('goes on after a restart with one that was still being generated, and says when it failed', async () => {
  const folder = await newDataFolder()
  const before = testGenerator()
  const core = await openTestCore(folder, { generator: before.generator })
  const { film, answer, jobs, rows } = await unclearNode(core, before, { variants: 2 })
  await answer('one')
  await answer('two', jobs[1])
  await core.close()
  const next = testGenerator()
  const again = await openTestCore(folder, { generator: next.generator })
  await expect.poll(() => next.followed.map(({ job }) => job).toSorted()).toEqual(['one', 'two'])
  await next.finish('Anna')
  await next.fail('Anna', new Refusal('Higgsfield could not make it.'))
  await expect.poll(async () => (await rows(again)).runs).toMatchObject([{ state: 'failed' }])
  expect(await film.results(again)).toEqual(['Anna: new'])
  expect((await rows(again)).jobs.map(({ state, reason }) => [state, reason]).toSorted()).toEqual([['arrived', null], ['failed', 'Higgsfield could not make it.']])
  expect(next.sent).toEqual([])
})

it('goes on counting for the Budget whatever the user answers, also after a restart and when what they took fails', async () => {
  const folder = await newDataFolder()
  const before = testGenerator()
  const core = await openTestCore(folder, { generator: before.generator })
  const film = await newProject(core)
  const anna = await film.add('image', 'Anna', 'red coat')
  await film.act('change_variants', { id: anna, variants: 2 })
  await film.act('set_budget', { id: film.id, credits: 5 })
  await generateUnclear(core, before, film, anna, AGENT)
  expect(await left(core, film.id)).toBe(1)
  const jobs = async (from: Core) => (await from.snapshot()).rows.jobs.map(({ state, higgsfieldId }) => [state, higgsfieldId])
  const [first, second] = (await core.snapshot()).rows.jobs.map(({ id }) => id)
  await film.act('answer_unclear_job', { id: first!, higgsfieldId: null })
  expect(await left(core, film.id)).toBe(1)
  await film.act('answer_unclear_job', { id: second!, higgsfieldId: 'theirs' })
  expect(await left(core, film.id)).toBe(1)
  await core.close()

  const next = testGenerator()
  const again = await openTestCore(folder, { generator: next.generator })
  expect(await left(again, film.id)).toBe(1)
  await next.fail('Anna', new Refusal('Higgsfield could not make it.'))
  await expect.poll(() => jobs(again)).toEqual([['unrecognised', null], ['failed', 'theirs']])
  expect(await left(again, film.id)).toBe(1)
  // What may have been spent is not there for an Agent to spend once more.
  waits(await again.run(AGENT, 'generate', { id: anna, credits: 4 }))
  expect(next.sent).toEqual([])
})

it('is still what the Agent started when it goes on', async () => {
  const core = shared()
  const film = await newProject(core)
  const anna = await film.add('image', 'Anna', 'red coat')
  await film.act('set_budget', { id: film.id, credits: 5 })
  const run = await generateUnclear(core, fake, film, anna, AGENT)
  const startedBy = async () => (await core.snapshot()).startedBy[run]
  expect(await startedBy()).toBeUndefined()
  const { id } = (await core.snapshot()).rows.jobs.find(({ runId }) => runId === run)!
  await film.act('answer_unclear_job', { id, higgsfieldId: 'theirs-by-agent' })
  expect(await startedBy()).toBe(AGENT.name)
  await fake.finish('Anna')
  await expect.poll(startedBy).toBeUndefined()
})

it('can be answered when its Node is gone, and what was taken goes to the Trash', async () => {
  const { core, film, anna, answer, rows, states } = await unclear()
  await film.act('delete_nodes', { ids: [anna] })
  const { runs, jobs } = await rows()
  expect(askedInTrash({ nodes: [], results: [], runs, jobs }).map(({ name }) => name)).toEqual(['Anna'])
  await answer('theirs-9')
  await fake.finish('Anna')
  await expect.poll(() => states()).toEqual(['done', 'arrived'])
  expect((await core.snapshot()).rows.results.filter(({ projectId }) => projectId === film.id)).toMatchObject([{ name: 'Anna', status: 'trashed' }])
})

it('is only for the user', async () => {
  const { core, jobs: [id], states } = await unclear()
  for (const higgsfieldId of ['theirs', null]) {
    const asked = { action: 'answer_unclear_job', input: { id, higgsfieldId } }
    for (const outcome of [await core.run(AGENT, asked.action, asked.input), await core.runTogether(AGENT, [asked])]) {
      expect(outcome).toMatchObject({ ok: false, reason: 'Only the user can do this. Ask them to do it in HiggsFlow.' })
    }
  }
  expect(await states()).toEqual(['failed', 'unclear'])
})

it('is passed over by undo, which leaves the Job and its Result alone, and by redo', async () => {
  const { core, film, anna, answer, states } = await unclear()
  await film.act('rename_node', { id: anna, name: 'Hanna' })
  await undo(core, film.id)
  await answer('theirs-8')
  // Settling it is nothing new on the Board, so what was undone can still be redone.
  await redo(core, film.id)
  await undo(core, film.id)
  expect((await film.node(anna)).name).toBe('Anna')
  await fake.finish('Anna')
  await expect.poll(() => states()).toEqual(['done', 'arrived'])
  await undo(core, film.id)
  expect(await states()).toEqual(['done', 'arrived'])
  expect(await film.results()).toEqual(['Anna: new'])
})
