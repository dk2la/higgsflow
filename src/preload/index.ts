import { contextBridge, ipcRenderer } from 'electron'
import type { AskedAction } from '../core/actions'
import type { Change, Outcome, Snapshot } from '../shared/changes'
import {
  CORE_CHANGE, CORE_PICTURE, CORE_REDO, CORE_REFRESH_MODELS, CORE_RUN, CORE_SNAPSHOT, CORE_UNDO, CORE_USE_PROJECT,
  WINDOW_CLOSING, WINDOW_READY_TO_CLOSE, type SnapshotAnswer,
} from '../shared/connection'

const api = {
  /** Does several Actions as one. */
  run: (asked: AskedAction[]): Promise<Outcome> => ipcRenderer.invoke(CORE_RUN, asked),
  /** `seen` is the id of the step that was named to the user. */
  undo: (projectId: string | null, seen: number): Promise<Outcome> => ipcRenderer.invoke(CORE_UNDO, projectId, seen),
  redo: (projectId: string | null): Promise<Outcome> => ipcRenderer.invoke(CORE_REDO, projectId),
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
