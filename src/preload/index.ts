import { contextBridge, ipcRenderer } from 'electron'
import type { Model, ModelSummary } from '../shared/types'

const api = {
  listModels: (): Promise<ModelSummary[]> => ipcRenderer.invoke('models:list'),
  getModel: (id: string): Promise<Model> => ipcRenderer.invoke('models:get', id),
}

export type HiggsflowApi = typeof api

contextBridge.exposeInMainWorld('higgsflow', api)
