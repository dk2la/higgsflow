import { cp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { Refusal, Unclear, type Core, type CoreOptions } from '../../src/core'
import { creditsUsed } from '../../src/shared/runs'
import { ask } from './asking'
import { AGENT, emptyFolder, ENOUGH, newDataFolder, newProject, NOON, openTestCore, testGenerator, USER } from './helper'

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
    async send(...given) {
      seen.push((await statesOf(core)).join())
      return fake.generator.send(...given)
    },
    async follow(id, ...rest) {
      seen.push(`${(await jobsOf(core)).find(({ higgsfieldId }) => higgsfieldId === id)!.state} as ${id}`)
      return fake.generator.follow(id, ...rest)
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
    () => Promise.reject(new Unclear('The connection was lost.')),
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
    ['arrived', null], ['failed', 'Higgsfield could not make it.'], ['failed', 'The picture was refused because of its content.'],
    ['unclear', 'The connection was lost.'],
  ])
  expect(fake.sent).toHaveLength(4)
  logged.mockRestore()
})

it('goes on with what was accepted after a crash, calls a Job that may have been sent unclear, and sends none again', async () => {
  const folder = await newDataFolder()
  const fake = testGenerator()
  const core = await openTestCore(folder, { generator: fake.generator })
  const { film, id } = await anna(core, 4)
  const max = await film.add('image', 'Max', 'beard')
  // Two were accepted, for two the answer does not come, and one waits for its turn.
  const answers = [async () => 'one', async () => 'two', () => new Promise<string>(() => {}), () => new Promise<string>(() => {})]
  fake.answers.send = () => answers.shift()!()
  for (const node of [id, max]) await film.generate(node)
  await expect.poll(async () => (await statesOf(core)).toSorted()).toEqual(['accepted', 'accepted', 'sending', 'sending', 'waiting'])
  const left = await emptyFolder()
  await cp(folder, left, { recursive: true })

  const next = testGenerator()
  const again = await openTestCore(left, { generator: next.generator })
  expect((await jobsOf(again)).map(({ state, sentAt, reason }) => [state, sentAt, reason]).toSorted()).toEqual([
    ['accepted', NOON, null], ['accepted', NOON, null], ['failed', null, 'HiggsFlow was closed before that.'],
    ['unclear', NOON, 'HiggsFlow was closed while it was being sent.'], ['unclear', NOON, 'HiggsFlow was closed while it was being sent.'],
  ])
  expect((await again.snapshot()).rows.runs).toMatchObject([{ name: 'Anna', state: 'running' }, { name: 'Max', state: 'interrupted' }])
  // Its Node can generate again.
  expect((await again.run(USER, 'generate', { id: max, credits: ENOUGH })).ok).toBe(true)
  await next.finish('Anna')
  await next.finish('Anna')
  await expect.poll(async () => (await again.snapshot()).rows.runs[0]!.state).toBe('failed')
  expect(await film.results(again)).toEqual(['Anna: new', 'Anna: new'])
  await expect.poll(() => next.followed.map(({ job }) => job).toSorted()).toEqual(['job-1', 'one', 'two'])
  expect(next.sent.map(({ name }) => name)).toEqual(['Max'])
})

it('sends what an Agent asked for only after the user approved, once for each Result, and goes on with it after a crash', async () => {
  const folder = await newDataFolder()
  const fake = testGenerator()
  const core = await openTestCore(folder, { generator: fake.generator })
  const { film, id } = await anna(core, 2)
  const approval = await ask(core, [['generate', { id, credits: 4 }]])
  expect([fake.sent, await jobsOf(core)]).toEqual([[], []])
  // Pressed again before the first answer came.
  const answers = await Promise.all([core.approve(USER, approval.id), core.approve(USER, approval.id)])
  expect(answers.map(({ ok }) => ok)).toEqual([true, false])
  await expect.poll(() => statesOf(core)).toEqual(['accepted', 'accepted'])
  expect(fake.sent).toMatchObject([1, 2].map(() => ({ name: 'Anna', settings: { prompt: 'red coat' } })))

  const left = await emptyFolder()
  await cp(folder, left, { recursive: true })
  const next = testGenerator()
  const again = await openTestCore(left, { generator: next.generator })
  expect(await again.approve(USER, approval.id)).toMatchObject({ ok: false })
  expect(Object.values((await again.snapshot()).startedBy)).toEqual([AGENT.name])
  await next.finish('Anna')
  await next.finish('Anna')
  await expect.poll(async () => (await again.snapshot()).rows.runs.map(({ state }) => state)).toEqual(['done'])
  expect(await film.results(again)).toEqual(['Anna: new', 'Anna: new'])
  expect([fake.sent.length, next.sent.length]).toEqual([2, 0])
  // Whoever asked for it is named, as if the app had never been closed.
  expect((await again.activity(20)).filter(({ actions }) => actions.includes('receive_result')).map(({ actor }) => actor)).toEqual([AGENT, AGENT])
})

it('ends a Run of which nothing was accepted when the app opens again', async () => {
  const folder = await newDataFolder()
  const fake = testGenerator()
  const core = await openTestCore(folder, { generator: fake.generator })
  const { film, id } = await anna(core, 1)
  fake.answers.send = () => new Promise(() => {})
  await film.generate(id)
  await expect.poll(() => statesOf(core)).toEqual(['sending'])
  const left = await emptyFolder()
  await cp(folder, left, { recursive: true })
  const again = await openTestCore(left, { generator: testGenerator().generator })
  expect((await again.snapshot()).rows).toMatchObject({ runs: [{ state: 'interrupted' }], jobs: [{ state: 'unclear' }] })
})

it('does not go on with practice', async () => {
  const folder = await newDataFolder()
  const fake = testGenerator()
  const core = await openTestCore(folder, { generator: { ...fake.generator, practice: true } })
  const { film, id } = await anna(core, 1)
  await film.generate(id)
  await expect.poll(() => statesOf(core)).toEqual(['accepted'])
  await core.close()
  const next = testGenerator()
  const again = await openTestCore(folder, { generator: next.generator })
  expect((await again.snapshot()).rows).toMatchObject({ runs: [{ state: 'interrupted' }], jobs: [{ state: 'failed' }] })
  expect(next.followed).toEqual([])
})

it('lets the answer for a Job that is being sent arrive before it closes', async () => {
  const folder = await newDataFolder()
  const fake = testGenerator()
  const core = await openTestCore(folder, { generator: fake.generator })
  const { film, id } = await anna(core, 1)
  let answer = (_id: string) => {}
  fake.answers.send = () => new Promise((resolve) => { answer = resolve })
  await film.generate(id)
  await expect.poll(() => fake.sent).toHaveLength(1)
  const closed = core.close()
  answer('one')
  await closed
  expect(await jobsOf(await openTestCore(folder, { generator: testGenerator().generator }))).toMatchObject([{ state: 'accepted', higgsfieldId: 'one' }])
})

it('lets a few Jobs be on their way at once, and the others wait for their turn in the order in which they came', async () => {
  const fake = testGenerator()
  const core = await openTestCore(undefined, { generator: fake.generator })
  const film = await newProject(core)
  const nodes: string[] = []
  for (const name of ['Anna', 'Max', 'Ben']) {
    const id = await film.add('image', name, 'red coat')
    await film.act('change_variants', { id, variants: 2 })
    await film.generate(id)
    nodes.push(id)
  }
  const sent = () => fake.sent.map(({ name }) => name)
  await expect.poll(sent).toEqual(['Anna', 'Anna', 'Max', 'Max'])
  expect((await statesOf(core)).filter((state) => state === 'waiting')).toHaveLength(2)
  await fake.finish('Max')
  await expect.poll(sent).toEqual(['Anna', 'Anna', 'Max', 'Max', 'Ben'])
  // One without a Result makes room as well.
  const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
  await fake.fail('Anna')
  await expect.poll(sent).toEqual(['Anna', 'Anna', 'Max', 'Max', 'Ben', 'Ben'])
  logged.mockRestore()
  for (const name of ['Anna', 'Max', 'Ben', 'Ben']) await fake.finish(name)
  await expect.poll(() => film.results()).toHaveLength(5)
})

it('asks for the price again before it sends a Job that waited for long, and sends none that takes more now', async () => {
  const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
  const fake = testGenerator()
  let now = NOON
  const core = await openTestCore(undefined, { generator: fake.generator, now: () => now })
  const film = await newProject(core)
  const [anna, max, ben] = [await film.add('image', 'Anna', 'a'), await film.add('image', 'Max', 'b'), await film.add('image', 'Ben', 'c')]
  await film.act('change_variants', { id: anna, variants: 4 })
  for (const id of [anna, max, ben]) await film.generate(id)
  await expect.poll(() => fake.sent).toHaveLength(4)
  now += 30 * 60_000
  fake.answers.price = async ({ name }) => ({ credits: name === 'Max' ? 3 : 1 })
  await fake.finish('Anna')
  await fake.finish('Anna')
  await expect.poll(() => fake.sent.map(({ name }) => name)).toEqual(['Anna', 'Anna', 'Anna', 'Anna', 'Ben'])
  const { runs, jobs } = (await core.snapshot()).rows
  expect(jobs.find(({ runId }) => runId === runs[1]!.id)).toMatchObject({ state: 'failed', sentAt: null, reason: 'It takes 3 credits now, not 2.' })
  logged.mockRestore()
})

it('sends nothing for which the disk has no room', async () => {
  const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
  const fake = testGenerator()
  const folder = await newDataFolder()
  const filesFolder = await emptyFolder()
  const core = await openTestCore(folder, { generator: fake.generator, filesFolder, freeSpace: async (path) => (path === filesFolder ? 80e6 : 1e12) })
  const { film, id } = await anna(core, 1)
  await film.generate(id)
  await expect.poll(async () => (await core.snapshot()).rows).toMatchObject({
    runs: [{ state: 'failed' }], jobs: [{ state: 'failed', sentAt: null, reason: expect.stringMatching(/^There is not enough space on the disk\. Free \d+ MB/) }],
  })
  expect(fake.sent).toEqual([])
  logged.mockRestore()
})

it('says on the Job what holds it up, for as long as it does', async () => {
  const fake = testGenerator()
  let held = (_reason: string | null) => {}
  const core = await openTestCore(undefined, { generator: {
    ...fake.generator,
    follow(id, order, following) { held = following.held; return fake.generator.follow(id, order, following) },
  } })
  const { film, id } = await anna(core, 1)
  await film.generate(id)
  await expect.poll(() => fake.followed).toHaveLength(1)
  const reason = async () => (await jobsOf(core))[0]!.reason
  held('No connection to Higgsfield.')
  await expect.poll(reason).toBe('No connection to Higgsfield.')
  held(null)
  await expect.poll(reason).toBe(null)
  held('Signed out of Higgsfield.')
  await fake.finish('Anna')
  await expect.poll(() => jobsOf(core)).toMatchObject([{ state: 'arrived', reason: null }])
  // It is not something that somebody did.
  expect(await core.activity(1)).toMatchObject([{ actions: ['receive_result'] }])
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

/** Two Runs with more Jobs than may be on their way at once, and the answers for them. */
async function moreThanGoAtOnce() {
  const folder = await newDataFolder()
  const fake = testGenerator()
  const answers = Array.from({ length: 8 }, () => Promise.withResolvers<string>())
  fake.answers.send = () => answers[fake.sent.length - 1]!.promise
  const core = await openTestCore(folder, { generator: fake.generator })
  const { film, id } = await anna(core, 4)
  const max = await film.add('image', 'Max', 'beard')
  await film.act('change_variants', { id: max, variants: 2 })
  for (const node of [id, max]) await film.generate(node)
  await expect.poll(() => fake.sent.length).toBe(4)
  const namesSent = () => fake.sent.map(({ name }) => name)
  return { folder, fake, core, film, id, answers, namesSent }
}
const said = async (core: Core) => (await jobsOf(core)).map(({ state, reason }) => (reason ? `${state}: ${reason}` : state)).toSorted()

it('is ready to restart once every Job that was being sent has its id or has ended, and sends no other one meanwhile', async () => {
  const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
  const { fake, core, film, answers, namesSent } = await moreThanGoAtOnce()
  let states: string[] | undefined
  const calledOff = new AbortController()
  const idle = core.idle(calledOff.signal).then(async () => { states = await said(core) })
  for (const [index, job] of ['one', 'two', 'three'].entries()) answers[index]!.resolve(job)
  await expect.poll(async () => (await statesOf(core)).filter((state) => state === 'accepted').length).toBe(3)
  // Frees places for those that wait.
  await fake.finish('Anna')
  await fake.finish('Anna')
  await expect.poll(async () => (await film.results()).length).toBe(2)
  // What the user or an Agent starts now is saved, and waits too.
  await film.generate(await film.add('image', 'Bea', 'blue coat'))
  expect(states).toBeUndefined()
  answers[3]!.reject(new Unclear('The connection was lost.'))
  await idle
  expect(states).toEqual(['accepted', 'arrived', 'arrived', 'unclear: The connection was lost.', 'waiting', 'waiting', 'waiting'])
  expect(namesSent()).toEqual(['Anna', 'Anna', 'Anna', 'Anna'])

  // The user thinks otherwise, or the new version could not be installed.
  for (const answer of answers.slice(4)) answer.resolve(`later ${answers.indexOf(answer)}`)
  calledOff.abort()
  await expect.poll(namesSent).toEqual(['Anna', 'Anna', 'Anna', 'Anna', 'Max', 'Max', 'Bea'])
  logged.mockRestore()
})

it('sends after a restart what waited for its turn, once, and never from the data of before', async () => {
  const { folder, core, film, answers, namesSent } = await moreThanGoAtOnce()
  const idle = core.idle(new AbortController().signal)
  for (const [index, answer] of answers.entries()) answer.resolve(`job ${index}`)
  await idle
  await core.close()
  expect(namesSent()).toEqual(['Anna', 'Anna', 'Anna', 'Anna'])
  // Such as the backup that a new version makes before it upgrades the data.
  const before = await emptyFolder()
  await cp(join(folder, 'database'), before, { recursive: true })

  const next = testGenerator()
  const again = await openTestCore(folder, { generator: next.generator })
  expect((await again.snapshot()).rows.runs.map(({ state }) => state)).toEqual(['running', 'running'])
  // Those that Higgsfield has are on their way already.
  await expect.poll(() => next.followed.length).toBe(4)
  expect(next.sent).toEqual([])
  for (let result = 0; result < 4; result++) await next.finish('Anna')
  await expect.poll(() => next.sent.map(({ name }) => name)).toEqual(['Max', 'Max'])
  for (let result = 0; result < 2; result++) await next.finish('Max')
  await expect.poll(async () => (await again.snapshot()).rows.runs.map(({ state }) => state)).toEqual(['done', 'done'])
  expect(await film.results(again)).toHaveLength(6)
  await again.close()

  await rm(join(folder, 'database'), { recursive: true })
  await cp(before, join(folder, 'database'), { recursive: true })
  const last = testGenerator()
  const old = await openTestCore(folder, { generator: last.generator })
  const notSent = 'failed: HiggsFlow was closed before that.'
  expect(await said(old)).toEqual(['accepted', 'accepted', 'accepted', 'accepted', notSent, notSent])
  await expect.poll(() => last.followed.length).toBe(4)
  expect(last.sent).toEqual([])
})

it('sends nothing that waited when the user quits, or opens the app long after the restart, or it takes more Credits by then', async () => {
  const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
  const states = async (folder: string, options: CoreOptions, count: number) => {
    const next = testGenerator()
    next.answers.price = async () => ({ credits: 3 })
    const core = await openTestCore(folder, { generator: next.generator, ...options })
    // They have to wait for a place first.
    if (count) for (let result = 0; result < 4; result++) await next.finish('Anna')
    await expect.poll(async () => (await said(core)).filter((each) => each.startsWith('failed')).length).toBe(2)
    expect(next.sent).toEqual([])
    return (await said(core)).filter((each) => each.startsWith('failed'))
  }
  const closed = 'failed: HiggsFlow was closed before that.'

  // The user quits while the restart is still waited for.
  const quit = await moreThanGoAtOnce()
  void quit.core.idle(new AbortController().signal)
  const closing = quit.core.close()
  for (const answer of quit.answers) answer.resolve(crypto.randomUUID())
  await closing
  expect(await states(quit.folder, {}, 0)).toEqual([closed, closed])

  const { folder, core, answers } = await moreThanGoAtOnce()
  const idle = core.idle(new AbortController().signal)
  for (const answer of answers) answer.resolve(crypto.randomUUID())
  await idle
  await core.close()
  const late = await emptyFolder()
  await cp(folder, late, { recursive: true })
  expect(await states(late, { now: () => NOON + 2 * 60 * 60_000 }, 0)).toEqual([closed, closed])
  const dearer = 'failed: It takes 3 credits now, not 2.'
  expect(await states(folder, { now: () => NOON + 5 * 60_000 }, 4)).toEqual([dearer, dearer])
  logged.mockRestore()
})
