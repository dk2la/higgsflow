import { describe, expect, it } from 'vitest'
import type { JobState, Rows } from '../../src/shared/changes'
import { settingParams } from '../../src/shared/params'
import { askedInTrash, creditsUsed, generatingSince, heldUp, jobsGoingOn, shownSettings, unfinished, unfinishedActions, unsettled, actionsOnResults } from '../../src/shared/runs'
import { recordedModel } from '../standIn'

const run = (id: string, more: Partial<Rows['runs']> = {}): Rows['runs'] => ({
  id, projectId: 'film', nodeId: 'anna', state: 'done', kind: 'image', name: 'Anna', prompt: '', modelId: 'm', modelName: 'M',
  settings: {}, credits: 2, madeFrom: '', count: 1, startedAt: 0, practice: false, budgetId: null, resultId: null, action: 'generate', position: 0, ...more,
})
const result = (id: string, runId: string | null, credits: number): Rows['results'] => ({
  id, projectId: 'film', nodeId: 'anna', runId, jobId: null, practice: false, kind: 'image', status: 'trashed', origin: 'generated', name: id, file: null, parts: [], seed: 1,
  prompt: '', modelId: null, modelName: 'M', settings: null, credits, madeFrom: null, cameFrom: null, createdAt: 0, position: 0,
})

const job = (runId: string, state: JobState, sentAt: number | null = 5, reason: string | null = null): Rows['jobs'] => ({
  id: `${runId} ${state}`, projectId: 'film', runId, state, sentAt, higgsfieldId: null, reason, position: 0,
})

describe('the Credits used', () => {
  it('count a Job from when it began to be sent, whatever became of it', () => {
    const runs = [run('a', { count: 3 }), run('b', { state: 'failed', credits: 0.1 })]
    expect(creditsUsed(runs, [job('a', 'waiting', null), job('a', 'sending'), job('a', 'arrived')])).toBe(4)
    // Something was in the way before it could be sent.
    expect(creditsUsed(runs, [job('b', 'failed', null)])).toBe(0)
    // Three times a tenth is 0.30000000000000004 to a computer.
    expect(creditsUsed(runs, [job('b', 'failed'), job('b', 'unclear'), job('b', 'accepted')])).toBe(0.3)
  })

  it('leave out what was only practice', () => {
    expect(creditsUsed([run('a', { practice: true }), run('b')], [job('a', 'arrived'), job('b', 'arrived')])).toBe(2)
  })
})

describe('what a Node says about its newest Run', () => {
  const said = (runs: Rows['runs'][], jobs: Rows['jobs'][] = [], results: Rows['results'][] = []) => unfinished(runs, jobs, results, 'anna')

  it('tells how many Results are missing, and why', () => {
    const failed = run('a', { state: 'failed' })
    expect(said([failed], [job('a', 'failed')])).toBe('The result did not arrive. You can generate again.')
    expect(said([failed], [job('a', 'failed', 5, 'Higgsfield could not make it.')])).toBe('The result did not arrive: Higgsfield could not make it. You can generate again.')
    expect(said([failed], [job('a', 'failed', null, 'Signed out of Higgsfield.')])).toBe('The result was not sent: Signed out of Higgsfield. You can generate again.')
    // Higgsfield's own words often have no full stop.
    expect(said([failed], [job('a', 'failed', 5, 'duration: Too long')])).toBe('The result did not arrive: duration: Too long. You can generate again.')
  })

  it('says the same only once for several, and each thing for itself', () => {
    const jobs = [job('a', 'arrived'), job('a', 'failed', null, 'Closed.'), job('a', 'failed', 5, 'Refused.'), job('a', 'failed', null, 'Closed.')]
    expect(said([run('a', { state: 'interrupted', count: 4 })], jobs))
      .toBe('2 of 4 results were not sent: Closed. 1 of 4 results did not arrive: Refused. You can generate again.')
  })

  it('says it also while others are still to come', () => {
    expect(said([run('a', { state: 'running', count: 2 })], [job('a', 'accepted'), job('a', 'failed', null, 'Closed.')])).toBe('1 of 2 results was not sent: Closed.')
    expect(said([run('a', { state: 'running', count: 2 })], [job('a', 'accepted'), job('a', 'waiting')])).toBeNull()
  })

  it('knows what was imported from a Project in which it was still waiting', () => {
    expect(said([run('a', { state: 'interrupted', count: 2 })], [job('a', 'waiting', null), job('a', 'arrived')])).toBe('1 of 2 results was not sent. You can generate again.')
  })

  it('leaves what the user still has to settle to its own question, and does not say to generate that again', () => {
    expect(said([run('a', { state: 'failed' })], [job('a', 'unclear')])).toBeNull()
    expect(said([run('a', { state: 'failed', count: 2 })], [job('a', 'unclear'), job('a', 'failed', 5, 'Refused.')]))
      .toBe('1 of 2 results did not arrive: Refused. You can generate again.')
  })

  it('tells only the number for a Run from before there were Jobs', () => {
    expect(said([run('a', { state: 'interrupted' })])).toBe('Interrupted: HiggsFlow closed before the result arrived. You can generate again.')
    expect(said([run('a', { state: 'interrupted', count: 3 })], [], [result('a1', 'a', 2)]))
      .toBe('Interrupted: HiggsFlow closed before 2 of 3 results arrived. You can generate again.')
  })

  it('says nothing once it generates again, or about another Node', () => {
    const old = run('a', { state: 'interrupted' })
    expect(said([old, run('b', { state: 'running' })])).toBeNull()
    expect(said([old, run('b')])).toBeNull()
    expect(said([{ ...old, nodeId: 'max' }])).toBeNull()
  })
})

describe('the question about unclear Jobs', () => {
  const asked = (runs: Rows['runs'][], jobs: Rows['jobs'][]) => unsettled(runs, jobs, 'anna').map(({ run, jobs, says }) => [run.id, jobs.length, says])
  const NOT_AGAIN = 'HiggsFlow does not send it again, because it may have cost credits.'

  it('says of how many Results nobody knows what became, and why', () => {
    const failed = run('a', { state: 'failed' })
    expect(asked([failed], [job('a', 'unclear', 5, 'No connection to Higgsfield.')]))
      .toEqual([['a', 1, `It is not known whether Higgsfield made the result: No connection to Higgsfield. ${NOT_AGAIN}`]])
    const some = [job('a', 'unclear', 5, 'Closed.'), job('a', 'arrived'), job('a', 'unclear'), job('a', 'unclear', 5, 'Closed.')]
    expect(asked([{ ...failed, count: 4 }], some))
      .toEqual([['a', 3, `It is not known whether Higgsfield made 2 of 4 results: Closed. It is not known whether Higgsfield made 1 of 4 results. ${NOT_AGAIN}`]])
  })

  it('stays for each Run of the Node until the user has answered, also while it generates again', () => {
    const runs = [run('a', { state: 'failed' }), run('b', { state: 'done' }), run('c', { state: 'running', count: 2 }), run('d', { nodeId: 'max' })]
    expect(asked(runs, [job('a', 'unclear'), job('b', 'arrived'), job('c', 'accepted'), job('c', 'unclear'), job('d', 'unclear')]).map(([id]) => id)).toEqual(['a', 'c'])
    expect(asked([run('a', { practice: true })], [job('a', 'unclear')])).toEqual([])
  })
})

it('tells what keeps Results from arriving, whatever Node the Runs belong to by now', () => {
  const runs = [run('a', { nodeId: 'gone', resultId: 'portrait' }), run('b', { nodeId: '', resultId: 'portrait', state: 'running' }), run('c', { state: 'running' })]
  const jobs = [job('a', 'accepted', 5, 'Old.'), job('b', 'accepted', 5, 'Signed out.'), job('c', 'accepted', 5, 'Signed out.'), job('c', 'waiting', null, 'Later.')]
  expect(heldUp(runs, jobs)).toBe('Signed out. Nothing is lost: HiggsFlow keeps trying.')
  expect(heldUp(runs.slice(0, 1), jobs)).toBeNull()
})

it('asks beside the Trash about what neither a Node nor the large view of a Result can ask about', () => {
  const asked = (more: Partial<Rows['runs']>, state: JobState = 'unclear', status: Rows['results']['status'] = 'kept') =>
    askedInTrash({ nodes: [{ id: 'anna' }], results: [{ id: 'portrait', status }], runs: [run('a', more)], jobs: [job('a', state)] }).length > 0
  expect(asked({})).toBe(false)
  expect(asked({ nodeId: 'gone' })).toBe(true)
  expect(asked({ nodeId: 'gone' }, 'failed')).toBe(false)
  expect(asked({ nodeId: 'gone', practice: true })).toBe(false)
  // One that was made of a Result belongs to that one, too.
  expect(asked({ nodeId: '', resultId: 'portrait' })).toBe(false)
  expect(asked({ nodeId: '', resultId: 'portrait' }, 'unclear', 'trashed')).toBe(true)
  expect(asked({ nodeId: 'anna', resultId: 'portrait' }, 'unclear', 'trashed')).toBe(false)
  expect(asked({ nodeId: 'gone', resultId: 'unknown' })).toBe(true)
})

it('waits for the Results of every Run of a Node that goes on', () => {
  const runs = [run('a', { state: 'running' }), run('b', { state: 'running' })]
  expect(jobsGoingOn(runs, [job('a', 'accepted'), job('b', 'waiting', null)], 'anna')!.map(({ runId }) => runId)).toEqual(['a', 'b'])
})

it('tells what a Node is still waiting for, first what was sent', () => {
  const jobs = [job('a', 'waiting', null), job('a', 'arrived'), job('a', 'accepted'), job('a', 'failed'), job('b', 'waiting', null)]
  expect(jobsGoingOn([run('a', { state: 'running' })], jobs, 'anna')!.map(({ state }) => state)).toEqual(['accepted', 'waiting'])
  expect(jobsGoingOn([run('a')], jobs, 'anna')).toBeNull()
})

it('tells since when a Node is generating: that of its newest Run, if there are several', () => {
  const runs = [run('a', { state: 'running', startedAt: 10 }), run('b', { state: 'running', startedAt: 20 }), run('c', { state: 'running', startedAt: 30, nodeId: 'max' }), run('d', { startedAt: 40 })]
  expect(generatingSince(runs, 'anna')).toBe(20)
  expect(generatingSince([run('d')], 'anna')).toBeNull()
})

it('shows only the settings that are single values, not what came through Ports', () => {
  expect(shownSettings({
    prompt: 'red coat', image_references: ['a'], start_image: 'b', aspect_ratio: '16:9', seed: null, duration: 5, sound: false, folder_id: 'x', extra: {},
  }, () => undefined)).toEqual([['aspect ratio', '16:9'], ['duration', '5'], ['sound', 'off']])
  expect(shownSettings(null, () => undefined)).toEqual([])
})

it('shows no setting that the Node does not have', () => {
  for (const id of ['seed_audio_1_5', 'mirelo_text_to_sfx_2', 'elevenlabs_v4', 'gpt_image_2_5', 'tripo_3d']) {
    const model = recordedModel(id)
    const sent = Object.fromEntries(model.params.map((param) => [param.name, param.default]))
    const onNode = settingParams(model).map(({ name }) => name.replaceAll('_', ' '))
    expect(shownSettings(sent, () => undefined).map(([name]) => name).filter((name) => !onNode.includes(name)), id).toEqual([])
  }
})

describe('a Run that upscales a Result or removes its background', () => {
  const upscaling = (id: string, more: Partial<Rows['runs']> = {}) => run(id, { resultId: 'portrait', action: 'upscale_result', ...more })
  const portrait = (more: Partial<Rows['results']> = {}): Rows['results'] => ({ ...result('portrait', 'a', 2), status: 'new', ...more })
  const said = (runs: Rows['runs'][], jobs: Rows['jobs'][], results = [portrait()]) =>
    unfinishedActions(runs, jobs, results).map(({ says }) => says)

  it('does not make its Node generate, nor count as its newest Run', () => {
    const runs = [run('a', { state: 'failed' }), upscaling('b', { state: 'running' })]
    const jobs = [job('a', 'failed'), job('b', 'accepted')]
    expect(jobsGoingOn(runs, jobs, 'anna')).toBeNull()
    expect(generatingSince(runs, 'anna')).toBeNull()
    expect(unfinished(runs, jobs, [], 'anna')).toBe('The result did not arrive. You can generate again.')
    expect(actionsOnResults(runs, jobs, ({ nodeId }) => nodeId === 'anna').map(({ job: { id }, action }) => [id, action])).toEqual([['b accepted', 'upscale_result']])
    // Whatever holds up a Result that is paid for is said on the Node.
    expect(heldUp(runs, [job('b', 'accepted', 5, 'No connection.')])).toBe('No connection. Nothing is lost: HiggsFlow keeps trying.')
  })

  it('says what became of it, and of which Result', () => {
    expect(said([upscaling('a', { state: 'failed' })], [job('a', 'failed', 5, 'Too large')]))
      .toEqual(['Upscaling "Anna": The result did not arrive: Too large. You can try again.'])
    expect(said([upscaling('a', { state: 'failed', action: 'remove_background' })], [job('a', 'failed', null, 'Closed.')]))
      .toEqual(['Removing the background of "Anna": The result was not sent: Closed. You can try again.'])
    expect(unsettled([upscaling('a', { state: 'failed' })], [job('a', 'unclear')], 'anna')[0]!.says)
      .toBe('Upscaling "Anna": It is not known whether Higgsfield made the result. HiggsFlow does not send it again, because it may have cost credits.')
  })

  it('says it until the same is tried again, the Node generates again or the Result is in the Trash', () => {
    const failed = [upscaling('a', { state: 'failed' })]
    const jobs = [job('a', 'failed')]
    expect(said(failed, jobs)).toHaveLength(1)
    // Something else about it, and another Result.
    expect(said([...failed, upscaling('b', { action: 'remove_background' }), upscaling('c', { resultId: 'other' })], jobs)).toHaveLength(1)
    expect(said([...failed, upscaling('b', { state: 'running' })], jobs)).toEqual([])
    expect(said([...failed, run('b', { state: 'running' })], jobs)).toEqual([])
    expect(said(failed, jobs, [portrait({ status: 'trashed' })])).toEqual([])
  })
})
