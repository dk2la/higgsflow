import type { Rows } from '../shared/changes'
import { RECEIVE_RESULT } from './activity'
import type { Made, Order } from './generator'
import { Pictures } from './pictures'
import type { Entry } from './save'
import type { RowStore } from './rows'
import type { Transaction } from '@electric-sql/pglite'

type Run = Rows['runs']

export const orderOf = (run: Run): Order => ({
  model: { id: run.modelId, name: run.modelName, kind: run.kind }, settings: run.settings, name: run.name,
})

/** Saves a Result that arrived in the Project and Node its Run was started from. */
export async function receiveResult(rows: RowStore, sql: Transaction, run: Run, made: Made, now: number): Promise<Entry & { result: null }> {
  const entry = { actions: [RECEIVE_RESULT], summary: `receive a Result of ${run.name}`, result: null }
  if (!(await rows.get('runs', run.id))) return entry // its Project was deleted
  await rows.insert('results', {
    id: crypto.randomUUID(), projectId: run.projectId, nodeId: run.nodeId, runId: run.id, kind: run.kind,
    // The Node may have been deleted meanwhile. Its undecided Results are in the Trash, and so is this one.
    status: (await rows.get('nodes', run.nodeId)) ? 'new' : 'trashed',
    origin: 'generated', name: run.name, pictureId: made.src === null ? null : await new Pictures(sql).add(made.src),
    seed: made.seed, prompt: run.prompt, modelId: run.modelId, modelName: run.modelName, settings: run.settings,
    credits: run.credits, madeFrom: run.madeFrom, createdAt: now, position: await rows.nextPosition(),
  })
  return entry
}

export async function endRun(rows: RowStore, run: Run, state: 'done' | 'failed'): Promise<Entry & { result: null }> {
  if (await rows.get('runs', run.id)) await rows.update('runs', run.id, { state })
  return { actions: [RECEIVE_RESULT], summary: `finish generating ${run.name}`, result: null }
}
