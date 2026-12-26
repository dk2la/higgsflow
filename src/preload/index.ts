import { contextBridge, ipcRenderer } from 'electron'
import type { ActionInputs } from '../core/actions'
import type { Change, Outcome, Snapshot } from '../shared/changes'
import { CORE_CHANGE, CORE_RUN, CORE_SNAPSHOT, type SnapshotAnswer } from '../shared/connection'
import type { Model, ModelSummary } from '../shared/types'

const api = {
  listModels: (): Promise<ModelSummary[]> => ipcRenderer.invoke('models:list'),
  getModel: (id: string): Promise<Model> => ipcRenderer.invoke('models:get', id),
  run: <Name extends keyof ActionInputs>(action: Name, input: ActionInputs[Name]): Promise<Outcome> =>
    ipcRenderer.invoke(CORE_RUN, action, input),
  snapshot: async (): Promise<Snapshot> => {
    const answer: SnapshotAnswer = await ipcRenderer.invoke(CORE_SNAPSHOT)
    if (!answer.ok) throw new Error(answer.reason)
    return answer.snapshot
  },
  /** Returns a function that stops listening. */
  onChange: (listener: (change: Change) => void): (() => void) => {
    const hear = (_event: unknown, change: Change) => listener(change)
    ipcRenderer.on(CORE_CHANGE, hear)
    return () => ipcRenderer.removeListener(CORE_CHANGE, hear)
  },
}

export type HiggsflowApi = typeof api

contextBridge.exposeInMainWorld('higgsflow', api)
