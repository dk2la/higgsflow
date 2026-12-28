import { chmod, cp, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { beforeEach, expect, it, vi } from 'vitest'
import { Refusal } from '../../src/core'
import { accepted, emptyFolder, ENOUGH, newDataFolder, newProject, NOON, openTestCore, refused, testGenerator, USER } from './helper'
import { jobsOf, names, notFound, scene, slowUpload, statesOf, usedIn } from './uploads'

/** When the files a Run needs are uploaded, and what becomes of its Jobs meanwhile. */
beforeEach(() => {
  const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
  return () => logged.mockRestore()
})

it('uploads a picture only after Generate was pressed, and once for all Results', async () => {
  const { fake, core, film, id, own, folder } = await scene()
  await film.act('change_variants', { id, variants: 3 })
  expect(await core.price(id)).toEqual({ credits: 6 })
  expect(fake.uploaded).toEqual([])
  await film.generate(id)
  await expect.poll(() => fake.sent).toHaveLength(3)
  expect(names(fake.uploaded)).toEqual(['me.png'])
  expect(fake.sentFiles).toEqual(Array(3).fill({ [own]: 'upload-1' }))
  for (let result = 0; result < 3; result++) await fake.finish('Scene')
  await expect.poll(() => statesOf(core)).toEqual(['arrived', 'arrived', 'arrived'])

  // Neither another Node nor a restart makes it upload the picture again.
  const max = await film.add('image', 'Max', 'at night')
  await film.act('put_in_port', { nodeId: max, resultId: own })
  await core.close()
  const again = await openTestCore(folder, { generator: fake.generator })
  await accepted(again, 'generate', { id: max, credits: ENOUGH })
  await expect.poll(() => fake.sent).toHaveLength(4)
  expect(fake.uploaded).toHaveLength(1)
  expect(fake.sentFiles.at(-1)).toEqual({ [own]: 'upload-1' })
})

it('uploads a file once for Runs that begin at the same moment, and sends nothing before it is there', async () => {
  const { fake, core, film, id, own } = await scene()
  const ends = slowUpload(fake)
  // The same picture, added a second time.
  const max = await film.add('image', 'Max', 'at night')
  const same = await film.picture(max, 'me.png', 'image_references')
  await film.act('change_variants', { id, variants: 2 })
  await Promise.all([film.generate(id), film.generate(max)])
  await expect.poll(() => statesOf(core)).toEqual(['uploading', 'uploading', 'uploading'])
  expect(fake.sent).toEqual([])
  expect(await usedIn(core)).toBe(0)
  await expect.poll(() => ends).toHaveLength(1)
  ends[0]!('picture-1')
  await expect.poll(() => fake.sent).toHaveLength(3)
  expect(fake.uploaded).toHaveLength(1)
  expect(fake.sentFiles.map((files) => JSON.stringify(files)).toSorted()).toEqual(
    [{ [own]: 'picture-1' }, { [own]: 'picture-1' }, { [same]: 'picture-1' }].map((files) => JSON.stringify(files)).toSorted(),
  )
})

it('sends nothing when the app quits or crashes while a file is uploaded, and reserves no Credits', async () => {
  const { fake, core, film, id, folder } = await scene()
  slowUpload(fake)
  await film.act('change_variants', { id, variants: 2 })
  await film.generate(id)
  await expect.poll(() => fake.uploaded).toHaveLength(1)
  const crashed = await emptyFolder()
  await cp(folder, crashed, { recursive: true })
  // Quitting does not wait for the upload.
  await core.close()
  for (const left of [folder, crashed]) {
    const next = testGenerator()
    const again = await openTestCore(left, { generator: next.generator })
    expect((await again.snapshot()).rows).toMatchObject({
      runs: [{ state: 'interrupted' }],
      jobs: Array(2).fill({ state: 'failed', sentAt: null, higgsfieldId: null, reason: 'HiggsFlow was closed before that.' }),
    })
    expect(await usedIn(again)).toBe(0)
    // Nothing goes on by itself.
    expect([next.uploaded, next.sent]).toEqual([[], []])
    await accepted(again, 'generate', { id, credits: ENOUGH })
    await expect.poll(() => next.sent).toHaveLength(2)
    expect(next.uploaded).toHaveLength(1)
  }
  expect(fake.sent).toEqual([])
})

it('says why a file could not be uploaded, sends nothing, and uploads it when the user generates again', async () => {
  const { fake, core, film, id } = await scene()
  fake.answers.upload = () => Promise.reject(new Refusal('No connection to Higgsfield.'))
  await film.generate(id)
  await expect.poll(async () => (await core.snapshot()).rows).toMatchObject({
    runs: [{ state: 'failed' }],
    jobs: [{ state: 'failed', sentAt: null, reason: '"me.png" could not be uploaded to Higgsfield. No connection to Higgsfield.' }],
  })
  expect(fake.sent).toEqual([])
  expect(await usedIn(core)).toBe(0)
  fake.answers.upload = async () => 'picture-1'
  await film.generate(id)
  await expect.poll(() => fake.sent).toHaveLength(1)
  expect(fake.uploaded).toHaveLength(2)
})

it('uploads nothing if it is not known who pays, or the file is gone or cannot be read', async () => {
  const { fake, core, film, id, folder } = await scene()
  const reason = async () => {
    await film.generate(id)
    await expect.poll(async () => (await statesOf(core)).every((state) => state === 'failed')).toBe(true)
    return (await jobsOf(core)).at(-1)
  }
  fake.answers.workspace = () => Promise.reject(new Refusal('Signed out of Higgsfield.'))
  expect(await reason()).toMatchObject({ sentAt: null, reason: 'Signed out of Higgsfield.' })
  // It goes while the user presses Generate, or while the Job waits for its turn.
  const file = join(folder, 'files', 'Film', 'me.png')
  fake.answers.workspace = async () => 'studio'
  fake.answers.price = async () => { await rename(file, `${file}.away`).catch(() => {}); return { credits: 2 } }
  expect(await reason()).toMatchObject({ sentAt: null, reason: expect.stringContaining('"me.png" is missing') })
  fake.answers.price = async () => ({ credits: 2 })
  await rename(`${file}.away`, file)
  await chmod(file, 0o000)
  expect(await reason()).toMatchObject({ sentAt: null, reason: '"me.png" could not be read.' })
  expect([fake.uploaded, fake.sent]).toEqual([[], []])
})

it('uploads a file once more when Higgsfield no longer knows it, and goes on with every Result of the Run', async () => {
  const { fake, core, film, id, own } = await scene()
  await film.generate(id)
  await fake.finish('Scene')
  await expect.poll(() => statesOf(core)).toEqual(['arrived'])
  fake.answers.send = async (_order, files) => (files[own] === 'upload-1' ? notFound() : `job-${fake.sent.length}`)
  await film.act('change_variants', { id, variants: 3 })
  await film.generate(id)
  for (let result = 0; result < 3; result++) await fake.finish('Scene')
  await expect.poll(async () => (await core.snapshot()).rows.runs.map(({ state }) => state)).toEqual(['done', 'done'])
  expect(fake.uploaded).toHaveLength(2)
  // Each was refused once and taken once.
  const taken = fake.sentFiles.slice(1).filter((files) => files[own] === 'upload-2')
  expect(taken).toHaveLength(3)
  expect(fake.sent.length - 1 - taken.length).toBeLessThanOrEqual(3)
  expect(await usedIn(core)).toBe(8)
})

it('gives up when Higgsfield does not know a file that was just uploaded again, and begins anew when the user does', async () => {
  const { fake, core, film, id } = await scene()
  fake.answers.send = notFound
  await film.generate(id)
  await expect.poll(async () => (await core.snapshot()).rows).toMatchObject({
    runs: [{ state: 'failed' }],
    jobs: [{ state: 'failed', reason: 'Higgsfield did not find the files it was to be made from, although they were uploaded again.' }],
  })
  expect(fake.sentFiles.map((files) => Object.values(files))).toEqual([['upload-1'], ['upload-2']])
  fake.answers.send = async () => 'job'
  await film.generate(id)
  await expect.poll(() => fake.sent).toHaveLength(3)
  expect(Object.values(fake.sentFiles[2]!)).toEqual(['upload-3'])
})

it('uploads nothing for a Job of a Project that was deleted before its turn', async () => {
  const { fake, core, film, id } = await scene({ moveToTrash: (path) => rm(path, { recursive: true }) })
  const busy = await newProject(core, 'Busy')
  const anna = await busy.add('image', 'Anna', 'red coat')
  await busy.act('change_variants', { id: anna, variants: 4 })
  await busy.generate(anna)
  await expect.poll(() => fake.sent).toHaveLength(4)
  await film.generate(id)
  expect((await core.run(USER, 'delete_project', { id: film.id })).ok).toBe(true)
  for (let result = 0; result < 4; result++) await fake.finish('Anna')
  await expect.poll(() => statesOf(core)).toEqual(['arrived', 'arrived', 'arrived', 'arrived'])
  // The next in the queue shows that this one had its turn.
  await busy.generate(anna)
  await expect.poll(() => fake.sent).toHaveLength(8)
  expect(fake.uploaded).toEqual([])
})

it('uploads nothing for a Job of a Project that is deleted right before that', async () => {
  const { fake, core, film, id } = await scene({ moveToTrash: (path) => rm(path, { recursive: true }) })
  // The last thing to be asked before uploading.
  let isDeleted = false
  fake.answers.workspace = async () => {
    isDeleted ||= (await core.run(USER, 'delete_project', { id: film.id })).ok
    return 'studio'
  }
  await film.generate(id)
  await expect.poll(() => isDeleted).toBe(true)
  const busy = await newProject(core, 'Busy')
  await busy.generate(await busy.add('image', 'Anna', 'red coat'))
  await expect.poll(() => fake.sent).toHaveLength(1)
  expect(fake.uploaded).toEqual([])
})

it('does not wait for an upload before a restart, and sends nothing after it', async () => {
  const { fake, core, film, id, folder } = await scene()
  slowUpload(fake)
  await film.generate(id)
  await expect.poll(() => fake.uploaded).toHaveLength(1)
  await core.idle(new AbortController().signal)
  await core.close()
  const next = testGenerator()
  const again = await openTestCore(folder, { generator: next.generator })
  expect(await jobsOf(again)).toMatchObject([{ state: 'failed', sentAt: null, reason: 'HiggsFlow was closed before that.' }])
  expect([fake.sent, next.uploaded, next.sent]).toEqual([[], [], []])
})

it('sends nothing when an upload ends right before a restart, until that is called off', async () => {
  let now = NOON
  const { fake, core, film, id, own } = await scene({ now: () => now })
  const ends = slowUpload(fake)
  await film.generate(id)
  await expect.poll(() => ends).toHaveLength(1)
  const calledOff = new AbortController()
  await core.idle(calledOff.signal)
  // The price is asked for again after the upload, and that is the last thing before a Job is sent.
  now += 5 * 60_000
  const asked = fake.asked.length
  ends[0]!('upload-1')
  await expect.poll(() => fake.asked.length).toBe(asked + 1)
  // Waits for whatever is being sent.
  await core.idle(calledOff.signal)
  expect(fake.sent).toEqual([])
  calledOff.abort()
  await expect.poll(() => fake.sentFiles).toEqual([{ [own]: 'upload-1' }])
  expect(fake.uploaded).toHaveLength(1)
})

it('never uploads what was only practice, whatever kind it is of, and says so', async () => {
  const folder = await newDataFolder()
  const practising = testGenerator()
  const before = await openTestCore(folder, { generator: { ...practising.generator, practice: true } })
  const film = await newProject(before)
  const made: Record<string, string> = {}
  for (const [kind, name, model, type] of [['image', 'Anna', 'z_image', 'image/svg+xml'], ['video', 'Rain', 'kling3_0', 'image/svg+xml'], ['audio', 'Tram', 'sonilo_music', 'image/svg+xml']] as const) {
    const node = await film.add(kind, name, 'at night', model)
    if (kind === 'audio') await film.act('change_setting', { id: node, name: 'duration', value: 10 })
    await film.generate(node)
    await practising.finish(name, 'drawing', type)
    await expect.poll(async () => (await film.board()).results.some((result) => result.name === name)).toBe(true)
    made[name] = (await film.board()).results.find((result) => result.name === name)!.id
    await film.act('keep_result', { id: made[name] })
  }
  await before.close()

  // Then the app is one that really generates.
  const fake = testGenerator()
  const core = await openTestCore(folder, { generator: fake.generator })
  const act = (action: string, input: unknown) => accepted<{ id: string }>(core, action, input)
  const { id: scene } = await act('add_node', { projectId: film.id, kind: 'video', name: 'Scene', x: 0, y: 0 })
  await act('choose_model', { id: scene, modelId: 'seedance_2_0' })
  await act('write_text', { id: scene, text: 'They run' })
  const says = (name: string) => `"${name}" is only a placeholder from practice, which HiggsFlow does not send to Higgsfield. Use a real one in its place.`
  for (const [name, port] of [['Anna', 'image_references'], ['Rain', 'video_references'], ['Tram', 'audio_references']] as const) {
    await act('put_in_port', { nodeId: scene, resultId: made[name], port })
    expect(await refused(core, 'generate', { id: scene, credits: ENOUGH })).toContain(says(name))
    expect(await core.price(scene)).toMatchObject({ unknown: expect.stringContaining(says(name)) })
  }
  expect([fake.uploaded, fake.sent]).toEqual([[], []])
})
