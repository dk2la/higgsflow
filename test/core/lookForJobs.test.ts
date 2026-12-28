import { expect, it } from 'vitest'
import type { RecentJob } from '../../src/core'
import type { FoundJobs } from '../../src/shared/foundJobs'
import { sharedCore } from '../agents/helper'
import { newProject, NOON, testGenerator } from './helper'
import { generateUnclear, unclearNode } from './unclearNode'

const MINUTE = 60_000

/** One on Higgsfield that could be what `unclear` asked for. */
const listed = (id: string, more: Partial<RecentJob> = {}): RecentJob => ({
  id, modelId: 'gpt_image_2_5', modelName: 'GPT Image 2.5', madeAt: NOON + 2000, state: 'finished', values: { prompt: 'red coat' }, files: [], picture: null, ...more,
})

const fake = testGenerator()
const shared = sharedCore({ generator: fake.generator, now: () => NOON })

/** A Node whose Jobs were sent without an answer, and what is found when somebody looks for them. */
async function unclear(how?: Parameters<typeof unclearNode>[2]) {
  const core = shared()
  const made = await unclearNode(core, fake, how)
  const look = () => core.lookForJobs(made.run)
  return {
    ...made, core, look,
    /** The ids of those that are shown when Higgsfield has these. */
    async shown(...jobs: RecentJob[]) {
      fake.answers.recent = async () => ({ jobs, isAll: true })
      return idsIn(await look())
    },
  }
}
const idsIn = (found: FoundJobs) => ('unknown' in found ? found.unknown : found.jobs.map(({ id }) => id))

it('shows only Jobs of the same Model with the same values, from around that time', async () => {
  const { shown } = await unclear({ settings: { aspect_ratio: '16:9' } })
  const values = { prompt: 'red coat', aspect_ratio: '16:9' }
  expect(await shown(
    listed('same', { values }),
    listed('before', { values, madeAt: NOON - 5 * MINUTE }),
    listed('too early', { values, madeAt: NOON - 60 * MINUTE }),
    listed('too late', { values, madeAt: NOON + 60 * MINUTE }),
    listed('another Model', { values, modelId: 'z_image', modelName: 'Z Image' }),
    listed('another text', { values: { ...values, prompt: 'red coats' } }),
    listed('another format', { values: { ...values, aspect_ratio: '1:1' } }),
    listed('made from a picture', { values, files: ['upload'] }),
  )).toEqual(['same', 'before'])
})

it('does not hide the right one because Higgsfield wrote it in another way', async () => {
  const { shown } = await unclear({ settings: { aspect_ratio: '16:9', resolution: '2k' } })
  const values = { prompt: 'red coat', aspect_ratio: '16:9', resolution: '2k', batch_size: 1 }
  const all = [
    // Defaults it filled in, and names the app does not know.
    listed('more', { values: { ...values, width: 1536, height: 1024, folder_id: null, seed: 81273 } }),
    listed('fewer', { values: { prompt: 'red coat' } }),
    listed('empty', { values: { ...values, resolution: null, aspect_ratio: '' } }),
    listed('large letters', { values: { ...values, resolution: '2K' } }),
    listed('a number as text', { values: { ...values, batch_size: '1' } }),
    listed('a list', { values: { ...values, aspect_ratio: ['16:9'] } }),
    // What the app itself puts in front of some texts, and spaces.
    listed('spaces', { values: { ...values, prompt: '\u200b red  coat\n' } }),
    listed('a better text', { values: { ...values, prompt: 'A coat, red as wine', original_prompt: 'red coat' } }),
    listed('a better text alone', { values: { ...values, prompt: 'A coat, red as wine', enhance_prompt: true } }),
    listed('a name of its own', { modelId: 'gpt_image_2_5_edit', modelName: 'Any', values }),
    listed('only the same name', { modelId: 'openai_picture', modelName: 'GPT Image 2.5', values }),
  ]
  expect(await shown(...all)).toEqual(all.map(({ id }) => id))
  expect(await shown(listed('a better text of another', { values: { ...values, prompt: 'A hat', original_prompt: 'a hat' } }))).toEqual([])
})

it('knows numbers, yes and no however they are written', async () => {
  const { shown } = await unclear({ modelId: 'kling3_0', settings: { duration: 8 } })
  const clip = (id: string, values: Record<string, unknown>) => listed(id, { modelId: 'kling3_0', values: { prompt: 'red coat', ...values } })
  expect(await shown(
    clip('the same', { duration: 8, sound: 'on' }), clip('as text', { duration: '8.0', sound: true }), clip('with a unit', { duration: '8s' }),
    clip('shorter', { duration: '5' }), clip('silent', { duration: 8, sound: false }),
  )).toEqual(['the same', 'as text', 'with a unit'])
})

it('compares the pictures it was made from, as far as it knows them', async () => {
  const { film, anna, core, rows } = await unclear()
  const [max, ben] = [await film.add('image', 'Max', 'beard'), await film.add('image', 'Ben')]
  await film.generate(max)
  await fake.finish('Max')
  await expect.poll(() => film.results()).toEqual(['Max: new'])
  await film.act('keep_result', { id: (await film.board()).results[0]!.id })
  await film.act('link', { from: max, to: anna, port: 'image_references' })
  const found = async (...jobs: RecentJob[]) => {
    const id = await generateUnclear(core, fake, film, anna)
    fake.answers.recent = async () => ({ jobs, isAll: true })
    return idsIn(await core.lookForJobs(id))
  }
  const theirs = (await rows()).jobs.find(({ state }) => state === 'arrived')!.higgsfieldId!
  expect(await found(listed('from Max', { files: [theirs] }), listed('from another', { files: ['other'] }), listed('does not say', {}), listed('from both', { files: ['other', theirs] })))
    .toEqual(['from Max', 'does not say', 'from both'])
  // Nobody knows yet what Higgsfield calls a picture of the user.
  await film.picture(ben, 'me.png')
  await film.act('link', { from: ben, to: anna, port: 'image_references' })
  expect(await found(listed('from both', { files: ['upload', theirs] }), listed('without Max', { files: ['upload'] }))).toEqual(['from both'])
})

it('leaves out what belongs to another Job of the app, also in another Project', async () => {
  const { core, shown } = await unclear()
  const other = await newProject(core, 'Other')
  await other.generate(await other.add('image', 'Ben', 'red coat', 'gpt_image_2_5'))
  const theirs = async () => (await core.snapshot()).rows.jobs.find(({ projectId }) => projectId === other.id)!.higgsfieldId
  await expect.poll(theirs).not.toBeNull()
  expect(await shown(listed((await theirs())!), listed('free'))).toEqual(['free'])
  await fake.finish('Ben')
})

it('gives those closest in time first, with the Job each would be, and where its picture is', async () => {
  const { core, look, jobs: [jobId] } = await unclear()
  fake.answers.recent = async () => ({ isAll: true, workspace: 'Studio Fox', jobs: [
    listed('late', { madeAt: NOON + 5 * MINUTE, state: 'goes on' }), listed('close', { picture: 'https://example.com/fox.webp' }),
  ] })
  expect(await look()).toEqual({ reachesBack: true, workspace: 'Studio Fox', jobs: [
    { id: 'close', madeAt: NOON + 2000, state: 'finished', hasPicture: true, jobId },
    { id: 'late', madeAt: NOON + 5 * MINUTE, state: 'goes on', hasPicture: false, jobId },
  ] })
  expect([core.pictureOfJob('close'), core.pictureOfJob('late'), core.pictureOfJob('gone')]).toEqual(['https://example.com/fox.webp', null, null])
})

it('says when it could not look, or not far enough back, and does not take that for nothing', async () => {
  const { core, look, states } = await unclear()
  const sent = fake.sent.length
  fake.answers.recent = async () => ({ jobs: [], isAll: true })
  expect(await look()).toEqual({ jobs: [], reachesBack: true })
  // Higgsfield names only the newest, and all of them are from later.
  fake.answers.recent = async () => ({ jobs: [listed('later', { madeAt: NOON + 60 * MINUTE })], isAll: false })
  expect(await look()).toEqual({ jobs: [], reachesBack: false })
  fake.answers.recent = async () => ({ jobs: [listed('later', { madeAt: NOON + 60 * MINUTE }), listed('earlier', { madeAt: NOON - 60 * MINUTE })], isAll: false })
  expect(await look()).toEqual({ jobs: [], reachesBack: true })
  fake.answers.recent = async () => ({ unknown: 'Signed out of Higgsfield.', problem: 'signed-out' })
  expect(await look()).toEqual({ unknown: 'Signed out of Higgsfield.', problem: 'signed-out' })
  fake.answers.recent = () => Promise.reject(new Error('no'))
  expect(await look()).toEqual({ unknown: 'HiggsFlow could not look at your Jobs on Higgsfield.' })
  expect(await core.lookForJobs('gone')).toEqual({ unknown: 'This Run no longer exists.' })
  // It only looks: nothing is sent, and nothing is decided.
  expect(fake.sent).toHaveLength(sent)
  expect(await states()).toEqual(['failed', 'unclear'])
})
