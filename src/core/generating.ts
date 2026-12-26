import type { Rows } from '../shared/changes'
import { RECEIVE_RESULT } from './activity'
import type { Made, Order } from './generator'
import type { Entry } from './save'
import type { RowStore } from './rows'

type Run = Rows['runs']

export const orderOf = (run: Run): Order => ({
  model: { id: run.modelId, name: run.modelName, kind: run.kind }, settings: run.settings, name: run.name,
})

/** Saves a Result that arrived in the Project and Node its Run was started from. `place` puts its file into the Project's folder. */
export async function receiveResult(rows: RowStore, run: Run, seed: Made['seed'], place: (() => Promise<string>) | null, now: number): Promise<Entry & { result: null }> {
  const entry = { actions: [RECEIVE_RESULT], summary: `receive a Result of ${run.name}`, result: null }
  if (!(await rows.get('runs', run.id))) return entry // its Project was deleted
  await rows.insert('results', {
    id: crypto.randomUUID(), projectId: run.projectId, nodeId: run.nodeId, runId: run.id, kind: run.kind,
    // The Node may have been deleted meanwhile. Its undecided Results are in the Trash, and so is this one.
    status: (await rows.get('nodes', run.nodeId)) ? 'new' : 'trashed',
    origin: 'generated', name: run.name, file: place && (await place()),
    seed, prompt: run.prompt, modelId: run.modelId, modelName: run.modelName, settings: run.settings,
    credits: run.credits, madeFrom: run.madeFrom, createdAt: now, position: await rows.nextPosition(),
  })
  return entry
}

export async function endRun(rows: RowStore, run: Run, state: 'done' | 'failed'): Promise<Entry & { result: null }> {
  if (await rows.get('runs', run.id)) await rows.update('runs', run.id, { state })
  return { actions: [RECEIVE_RESULT], summary: `finish generating ${run.name}`, result: null }
}
