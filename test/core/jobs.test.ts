import { cp } from 'node:fs/promises'
import { expect, it, vi } from 'vitest'
import { Refusal, type Core } from '../../src/core'
import type { Rows } from '../../src/shared/changes'
import { creditsUsed } from '../../src/shared/runs'
import { emptyFolder, newDataFolder, newProject, NOON, openTestCore, testGenerator } from './helper'

const jobsOf = async (core: Core) => (await core.snapshot()).rows.jobs
const statesOf = async (core: Core) => (await jobsOf(core)).map(({ state }) => state)

/** A Node that asks for several Results. */
async function anna(core: Core, variants: number) {
  const film = await newProject(core)
  const id = await film.add('image', 'Anna', 'red coat')
  await film.act('change_variants', { id, variants })
  return { film, id }
}

it('saves a Job for each Result together with the Run, and each step of a Job before the next one is taken', async () => {
  const fake = testGenerator()
  const seen: string[] = []
  const core: Core = await openTestCore(undefined, { generator: {
    ...fake.generator,
    async send(order) {
      seen.push((await statesOf(core)).join())
      return fake.generator.send(order)
    },
    async follow(id, order) {
      seen.push(`${(await jobsOf(core)).find(({ higgsfieldId }) => higgsfieldId === id)!.state} as ${id}`)
      return fake.generator.follow(id, order)
    },
  } })
  const { film, id } = await anna(core, 1)
  const steps: string[][] = []
  core.onChange(({ written }) => steps.push(written.map(({ table, row }) => (row && 'state' in row ? `${table} ${row.state}` : table))))
  await film.generate(id)
  await fake.finish('Anna')
  await expect.poll(() => steps).toEqual([
    ['runs running', 'jobs waiting'], ['jobs sending'], ['jobs accepted'], ['results', 'jobs arrived', 'runs done'],
  ])
  expect(seen).toEqual(['sending', 'accepted as job-1'])
  const { rows } = await core.snapshot()
  const [job] = rows.jobs
  expect(job).toMatchObject({ projectId: film.id, runId: rows.runs[0]!.id, sentAt: NOON, higgsfieldId: 'job-1', reason: null })
  expect(rows.results.at(-1)).toMatchObject({ jobId: job!.id, runId: rows.runs[0]!.id })
})

it('tells a Job that was refused from one that may have been taken, and never sends either again', async () => {
  const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
  const fake = testGenerator()
  const core = await openTestCore(undefined, { generator: fake.generator })
  const { film, id } = await anna(core, 4)
  const answers = [
    () => Promise.reject(new Refusal('The picture was refused because of its content.')),
    () => Promise.reject(new Error('The connection was lost')),
    async () => 'one',
    async () => 'two',
  ]
  fake.answers.send = () => answers.shift()!()
  await film.generate(id)
  await expect.poll(async () => (await statesOf(core)).toSorted()).toEqual(['accepted', 'accepted', 'failed', 'unclear'])
  expect((await core.snapshot()).rows.runs).toMatchObject([{ state: 'running' }])
  await fake.finish('Anna')
  await expect.poll(() => film.results()).toEqual(['Anna: new'])
  await fake.fail('Anna', new Refusal('Higgsfield could not make it.'))
  await expect.poll(async () => (await core.snapshot()).rows.runs[0]!.state).toBe('failed')
  expect((await jobsOf(core)).map(({ state, reason }) => [state, reason]).toSorted()).toEqual([
    ['arrived', null], ['failed', 'Higgsfield could not make it.'], ['failed', 'The picture was refused because of its content.'], ['unclear', null],
  ])
  expect(fake.sent).toHaveLength(4)
  logged.mockRestore()
})

it('keeps what is known of each Job when the app crashes, calls one that may have been sent unclear, and sends none again', async () => {
  const folder = await newDataFolder()
  const fake = testGenerator()
  const core = await openTestCore(folder, { generator: fake.generator })
  const { film, id } = await anna(core, 3)
  // One has its Result, one was accepted, and for one the answer does not come.
  const answers = [async () => 'one', async () => 'two', () => new Promise<string>(() => {})]
  fake.answers.send = () => answers.shift()!()
  await film.generate(id)
  await fake.finish('Anna')
  await expect.poll(async () => (await statesOf(core)).toSorted()).toEqual(['accepted', 'arrived', 'sending'])
  const before = await jobsOf(core)
  const left = await emptyFolder()
  await cp(folder, left, { recursive: true })

  const next = testGenerator()
  const again = await openTestCore(left, { generator: next.generator })
  expect(await jobsOf(again)).toEqual(before.map((job): Rows['jobs'] => (job.state === 'sending' ? { ...job, state: 'unclear' } : job)))
  expect((await again.snapshot()).rows.runs).toMatchObject([{ state: 'interrupted' }])
  await again.close()
  const third = await openTestCore(left, { generator: next.generator })
  expect((await statesOf(third)).toSorted()).toEqual(['accepted', 'arrived', 'unclear'])
  expect(next.sent).toEqual([])
})

it('sends nothing that could not be saved as sending before', async () => {
  const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
  const fake = testGenerator()
  let free = 1e12
  const core = await openTestCore(undefined, { generator: fake.generator, freeSpace: async () => free })
  const { film, id } = await anna(core, 1)
  core.onChange(({ written }) => { if (written.some(({ table }) => table === 'runs')) free = 0 })
  await film.generate(id)
  await vi.waitFor(() => expect(logged).toHaveBeenCalledTimes(2))
  expect(await statesOf(core)).toEqual(['waiting'])
  free = 1e12
  await expect.poll(async () => (await core.snapshot()).rows, { timeout: 20_000 }).toMatchObject({ runs: [{ state: 'failed' }], jobs: [{ state: 'failed', sentAt: null }] })
  expect(fake.sent).toEqual([])
  logged.mockRestore()
})

it('marks what a generator made that only pretends, and copies of it, and counts no Credits for it', async () => {
  const fake = testGenerator()
  const core = await openTestCore(undefined, { generator: { ...fake.generator, practice: true } })
  const { film, id } = await anna(core, 1)
  await film.generate(id)
  await fake.finish('Anna')
  await expect.poll(() => film.results()).toEqual(['Anna: new'])
  await film.act('put_result_on_board', { id: (await film.board()).results[0]!.id, x: 0, y: 0 })
  await film.picture(id, 'me.png')
  const { rows } = await core.snapshot()
  expect(rows.runs).toMatchObject([{ practice: true, credits: 2 }])
  expect((await film.board()).results.map(({ name, practice }) => [name, practice])).toEqual([['Anna', true], ['Anna', true], ['me.png', false]])
  expect(creditsUsed(rows.runs, rows.jobs)).toBe(0)
})

it('is idle once every Job was taken by Higgsfield or ended, and does not wait for Results', async () => {
  const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
  const fake = testGenerator()
  const core = await openTestCore(undefined, { generator: fake.generator })
  await core.idle()
  const { film, id } = await anna(core, 2)
  const taken = [Promise.withResolvers<string>(), Promise.withResolvers<string>()]
  const answers = [...taken]
  fake.answers.send = () => answers.shift()!.promise
  await film.generate(id)
  let states: string[] | undefined
  const idle = core.idle().then(async () => { states = await statesOf(core) })
  await expect.poll(() => fake.sent.length).toBe(2)
  taken[0]!.resolve('one')
  await expect.poll(() => statesOf(core)).toContain('accepted')
  expect(states).toBeUndefined()
  // Something that begins while somebody waits is waited for too.
  const bea = await film.add('image', 'Bea', 'blue coat')
  const third = Promise.withResolvers<string>()
  answers.push(third)
  await film.generate(bea)
  taken[1]!.reject(new Error('The connection was lost'))
  await expect.poll(() => statesOf(core)).toContain('unclear')
  expect(states).toBeUndefined()
  third.resolve('three')
  await idle
  // Both Runs still wait for a Result.
  expect(states!.toSorted()).toEqual(['accepted', 'accepted', 'unclear'])
  logged.mockRestore()
})
