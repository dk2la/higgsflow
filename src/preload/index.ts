import { contextBridge, ipcRenderer } from 'electron'
import type { ActionInputs } from '../core/actions'
import type { Change, Outcome, Snapshot } from '../shared/changes'
import { APP_QUIT, CORE_CHANGE, CORE_RUN, CORE_SNAPSHOT, DATA_PROBLEM, DATA_RESTORE, type DataProblem, type SnapshotAnswer } from '../shared/connection'
import type { Model, ModelSummary } from '../shared/types'

const api = {
  /** Answers when it is clear whether the data opens. `null` if it does. */
  dataProblem: (): Promise<DataProblem | null> => ipcRenderer.invoke(DATA_PROBLEM),
  /** Restores the backup named in the problem and opens the data. Answers like `dataProblem`. */
  restoreBackup: (): Promise<DataProblem | null> => ipcRenderer.invoke(DATA_RESTORE),
  quit: (): Promise<void> => ipcRenderer.invoke(APP_QUIT),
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
