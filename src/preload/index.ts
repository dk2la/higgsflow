import { contextBridge, ipcRenderer } from 'electron'
import type { AskedAction } from '../core/actions'
import type { Change, Outcome, Snapshot } from '../shared/changes'
import {
  APP_QUIT, CORE_CHANGE, CORE_PICTURE, CORE_REFRESH_MODELS, CORE_RUN, CORE_SNAPSHOT, CORE_USE_PROJECT, DATA_PROBLEM,
  DATA_RESTORE, WINDOW_CLOSING, WINDOW_READY_TO_CLOSE, type DataProblem, type SnapshotAnswer,
} from '../shared/connection'

const api = {
  /** Answers when it is clear whether the data opens. `null` if it does. */
  dataProblem: (): Promise<DataProblem | null> => ipcRenderer.invoke(DATA_PROBLEM),
  /** Restores the backup named in the problem and opens the data. Answers like `dataProblem`. */
  restoreBackup: (): Promise<DataProblem | null> => ipcRenderer.invoke(DATA_RESTORE),
  quit: (): Promise<void> => ipcRenderer.invoke(APP_QUIT),
  /** Does several Actions as one. */
  run: (asked: AskedAction[]): Promise<Outcome> => ipcRenderer.invoke(CORE_RUN, asked),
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
  /** The data URL of a picture, by its id. */
  picture: (id: string): Promise<string | null> => ipcRenderer.invoke(CORE_PICTURE, id),
  /** Remembers which Project to open at the next start. */
  useProject: (id: string): void => ipcRenderer.send(CORE_USE_PROJECT, id),
  /** Reads the Models from Higgsfield again. False if it did not answer. */
  refreshModels: (): Promise<boolean> => ipcRenderer.invoke(CORE_REFRESH_MODELS),
  /** The window closes only when what `save` returns is done. */
  onClosing: (save: () => Promise<unknown>): void => {
    ipcRenderer.on(WINDOW_CLOSING, () => void save().catch(() => {}).then(() => ipcRenderer.send(WINDOW_READY_TO_CLOSE)))
  },
}

export type HiggsflowApi = typeof api

contextBridge.exposeInMainWorld('higgsflow', api)
