import { describe, expect, it } from 'vitest'
import type { Rows } from '../../src/shared/changes'
import { creditsUsed, shownSettings, unfinished } from '../../src/shared/runs'

const run = (id: string, more: Partial<Rows['runs']> = {}): Rows['runs'] => ({
  id, projectId: 'film', nodeId: 'anna', state: 'done', kind: 'image', name: 'Anna', prompt: '', modelId: 'm', modelName: 'M',
  settings: {}, credits: 2, madeFrom: '', count: 1, startedAt: 0, position: 0, ...more,
})
const result = (id: string, runId: string | null, credits: number): Rows['results'] => ({
  id, projectId: 'film', nodeId: 'anna', runId, kind: 'image', status: 'trashed', origin: 'generated', name: id, file: null, seed: 1,
  prompt: '', modelId: null, modelName: 'M', settings: null, credits, madeFrom: null, createdAt: 0, position: 0,
})

describe('the Credits used', () => {
  it('count a Run for all Results it asked for, whatever became of it', () => {
    const runs = [run('a', { count: 3 }), run('b', { state: 'interrupted' }), run('c', { state: 'failed', credits: 0.5 })]
    expect(creditsUsed(runs, [result('a1', 'a', 2), result('a2', 'a', 2)])).toBe(8.5)
  })

  it('count a Result without a Run once, by its own Credits', () => {
    expect(creditsUsed([run('a')], [result('a1', 'a', 2), result('old', null, 7), result('copy', null, 0)])).toBe(9)
  })
})

describe('what a Node says about its newest Run', () => {
  const said = (runs: Rows['runs'][], results: Rows['results'][] = []) => unfinished(runs, results, 'anna')

  it('tells how many Results are missing', () => {
    expect(said([run('a', { state: 'interrupted' })])).toBe('Interrupted: HiggsFlow closed before the result arrived. You can generate again.')
    expect(said([run('a', { state: 'interrupted', count: 3 })], [result('a1', 'a', 2)]))
      .toBe('Interrupted: HiggsFlow closed before 2 of 3 results arrived. You can generate again.')
    expect(said([run('a', { state: 'failed', count: 2 })], [result('a1', 'a', 2)])).toBe('1 of 2 results did not arrive. You can generate again.')
  })

  it('says nothing once it generates again, or about another Node', () => {
    const old = run('a', { state: 'interrupted' })
    expect(said([old, run('b', { state: 'running' })])).toBeNull()
    expect(said([old, run('b')])).toBeNull()
    expect(said([{ ...old, nodeId: 'max' }])).toBeNull()
  })
})

it('shows only the settings that are single values, not what came through Ports', () => {
  expect(shownSettings({
    prompt: 'red coat', image_references: ['a'], start_image: 'b', aspect_ratio: '16:9', seed: null, duration: 5, sound: false, folder_id: 'x', extra: {},
  }, () => undefined)).toEqual([['aspect ratio', '16:9'], ['duration', '5'], ['sound', 'off']])
  expect(shownSettings(null, () => undefined)).toEqual([])
})
