import { expect, it } from 'vitest'
import { higgsfieldCli } from '../../src/main/higgsfield'
import { ProgramMissing } from '../../src/main/programs'
import { emptyFolder } from '../core/helper'
import { listedJob, standIn, type Answer } from '../standIn'
import { noNetworkElsewhere, noWorkspace, serverBroken, signedOutElsewhere } from '../standIn/failures'

/** How the app reads the newest Jobs of the user, on a stand-in for the CLI. */
async function connected(list?: Answer) {
  const cli = await standIn(await emptyFolder())
  if (list) await cli.answer('generate list', list)
  return { cli, higgsfield: higgsfieldCli(cli, 5000) }
}
const id = (last: string) => `00000000-0000-4000-8000-00000000000${last}`

it('reads what the newest Jobs were made with, and what became of them', async () => {
  const { cli, higgsfield } = await connected({ json: [
    listedJob({ id: id('1'), status: 'in_progress', params: { prompt: 'a red fox', width: 1024 }, result_url: null }),
    listedJob({
      id: id('2'), job_type: 'seedream_5_edit', display_name: 'Seedream 5', created_at: '2026-12-28T09:30:00.12Z', status: 'completed',
      params: { prompt: 'a fox', medias: [{ role: 'image', data: { id: id('9'), type: 'image_job', url: 'https://example.com/old.png' } }] },
      result_url: 'https://example.com/fox.png', min_result_url: 'https://example.com/fox_min.webp',
    }),
    listedJob({ id: id('3'), status: 'nsfw', result_url: null }),
    // Whatever Higgsfield calls it, only an end that is known is one.
    listedJob({ id: id('4'), status: 'polishing', result_url: null }),
    listedJob({ id: id('5'), status: 'completed', result_url: 'https://example.com/owl.png' }),
    listedJob({ id: id('6'), status: 'completed', result_url: 'http://example.com/owl.png' }),
  ] })
  expect(await higgsfield.recent('image')).toEqual({
    isAll: true, workspace: 'Studio Fox',
    jobs: [
      { id: id('1'), modelId: 'z_image', modelName: 'Z Image', madeAt: Date.UTC(2026, 11, 28, 9, 30, 0, 123), state: 'goes on', values: { prompt: 'a red fox', width: 1024 }, files: [], picture: null },
      {
        id: id('2'), modelId: 'seedream_5_edit', modelName: 'Seedream 5', madeAt: Date.UTC(2026, 11, 28, 9, 30, 0, 120), state: 'finished',
        values: { prompt: 'a fox', medias: expect.any(Array) }, files: [id('9')], picture: 'https://example.com/fox_min.webp',
      },
      expect.objectContaining({ id: id('3'), state: 'ended', picture: null }),
      expect.objectContaining({ id: id('4'), state: 'goes on' }),
      expect.objectContaining({ id: id('5'), state: 'finished', picture: 'https://example.com/owl.png' }),
      expect.objectContaining({ id: id('6'), state: 'finished', picture: null }),
    ],
  })
  expect(await cli.calls('generate')).toEqual([['generate', 'list', '--size', '100', '--image', '--json']])
})

it('asks only for one kind, where Higgsfield can, because it gives no more than a hundred', async () => {
  const { cli, higgsfield } = await connected({ json: Array.from({ length: 100 }, () => listedJob({ result_url: 'https://example.com/clip.mp4' })) })
  // The file of a video is no picture.
  expect(await higgsfield.recent('video')).toMatchObject({ isAll: false, jobs: expect.arrayContaining([expect.objectContaining({ picture: null })]) })
  for (const kind of ['audio', '3d'] as const) await higgsfield.recent(kind)
  expect((await cli.calls('generate list')).map((args) => args.slice(4, -1))).toEqual([['--video'], ['--audio'], []])
})

it('names the workspace it looked in, if there are others', async () => {
  const { cli, higgsfield } = await connected({ json: [] })
  const workspace = (name: string | null, is_selected: boolean) => ({ id: name ?? 'none', name, plan_type: 'pro', credits: 5, is_selected, user_role: 'owner' })
  await cli.answer('workspace list', { json: [workspace('Studio Fox', true)] })
  expect(await higgsfield.recent('image')).toEqual({ isAll: true, jobs: [] })
  await cli.answer('workspace list', { json: [workspace('Studio Fox', false), workspace('Studio Owl', true)] })
  expect(await higgsfield.recent('image')).toEqual({ isAll: true, jobs: [], workspace: 'Studio Owl' })
  await cli.answer('workspace list', { json: [workspace('Studio Fox', false), workspace(null, true)] })
  expect(await higgsfield.recent('image')).toEqual({ isAll: true, jobs: [], workspace: '' })
  // The Jobs are what was asked for.
  await cli.answer('workspace list', serverBroken)
  expect(await higgsfield.recent('image')).toEqual({ isAll: true, jobs: [] })
})

it.each<[string, Answer, object]>([
  ['signed out', signedOutElsewhere, { unknown: 'Signed out of Higgsfield.', problem: 'signed-out' }],
  ['without a connection', noNetworkElsewhere, { unknown: 'No connection to Higgsfield.', problem: 'no-connection' }],
  ['without a workspace', noWorkspace, { unknown: 'No workspace chosen.', problem: 'no-workspace' }],
  ['when the server broke', serverBroken, { unknown: 'Higgsfield API error (HTTP 500). request failed with status 500 Internal Server Error' }],
  ['when it understands nothing', { json: { jobs: [] } }, { unknown: 'Higgsfield’s CLI gave an answer that HiggsFlow does not understand.' }],
  ['when it does not know when a Job was made', { json: [listedJob({ created_at: 'today' })] }, { unknown: 'Higgsfield’s CLI gave an answer that HiggsFlow does not understand.' }],
])('says why it could not look %s, and does not take that for no Jobs', async (_what, answer, says) => {
  const { higgsfield } = await connected(answer)
  expect(await higgsfield.recent('image')).toEqual(says)
})

it('says so when there is no CLI', async () => {
  const higgsfield = higgsfieldCli({ toStart: () => Promise.reject(new ProgramMissing('Higgsfield’s CLI was not found.', null)) })
  expect(await higgsfield.recent('image')).toEqual({ unknown: 'Higgsfield’s CLI is missing.', problem: 'no-cli' })
})
