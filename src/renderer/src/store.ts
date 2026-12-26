import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { fingerprint, fullText, problems, runParams } from '../../shared/board'
import { addLink, canLink, defaultPort, inputPorts } from '../../shared/ports'
import { SAMPLE_MODELS } from '../../shared/sampleModels'
import type { BoardNode, Kind, Model, ModelGroup, ModelSummary, Project, Result, Setting } from '../../shared/types'
import { fakeCredits, fakeDelay, fakePicture } from './fake'
import { exampleProject } from './example'

export type Panel = 'assets' | 'trash' | 'models' | null

interface State {
  projects: Project[]
  projectId: string
  groups: ModelGroup[]
  models: ModelSummary[]
  /** Full descriptions, loaded when a Model is first used. */
  details: Record<string, Model>
  modelSource: 'loading' | 'higgsfield' | 'samples'
  /** How many Results each Node is waiting for. */
  running: Record<string, number>
  /** Problems shown after the user pressed Generate, by Node. */
  errors: Record<string, string[]>
  panel: Panel
  /** The Result shown large. */
  viewing: string | null
}

export const useStore = create<State>()(
  persist(
    (): State => ({
      projects: [exampleProject()],
      projectId: 'example',
      groups: [
        { id: 'images', name: 'Image gens', modelIds: ['gpt_image_2_5', 'z_image', 'nano_banana_pro'], aspectRatio: null },
        { id: 'anime', name: 'Anime image gens', modelIds: [], aspectRatio: '9:16' },
        { id: 'videos', name: 'Video gens', modelIds: ['seedance_2_0', 'kling3_0', 'veo3_1'], aspectRatio: null },
        { id: 'sound', name: 'Music and voice', modelIds: ['sonilo_music', 'seed_audio'], aspectRatio: null },
        { id: '3d', name: '3D', modelIds: ['image_to_3d', 'tripo_3d'], aspectRatio: null },
      ],
      models: SAMPLE_MODELS,
      details: Object.fromEntries(SAMPLE_MODELS.map((model) => [model.id, model])),
      modelSource: 'loading',
      running: {},
      errors: {},
      panel: null,
      viewing: null,
    }),
    {
      name: 'higgsflow-prototype',
      partialize: ({ projects, projectId, groups, details }) => ({ projects, projectId, groups, details }),
    },
  ),
)

const get = useStore.getState
const set = (change: Partial<State> | ((state: State) => Partial<State>)): void => {
  useStore.setState(change)
}
const newId = () => crypto.randomUUID()

export const currentProject = (state: State): Project =>
  state.projects.find((project) => project.id === state.projectId) ?? state.projects[0]!
export const useProject = (): Project => useStore(currentProject)

function editProject(id: string, change: (project: Project) => Partial<Project>): void {
  set((state) => ({
    projects: state.projects.map((project) => (project.id === id ? { ...project, ...change(project) } : project)),
  }))
}
const edit = (change: (project: Project) => Partial<Project>) => editProject(get().projectId, change)

// Models

export async function loadModels(): Promise<void> {
  try {
    set({ models: await window.higgsflow.listModels(), modelSource: 'higgsfield' })
    // The bundled descriptions may be old: refresh the ones in use.
    const used = new Set(get().projects.flatMap((project) => project.nodes.map((node) => node.modelId)))
    await Promise.all([...used].map((id) => id && loadModel(id, true)))
  } catch {
    set({ models: SAMPLE_MODELS, modelSource: 'samples' })
  }
}

async function loadModel(id: string, refresh = false): Promise<void> {
  if (get().details[id] && !refresh) return
  try {
    const model = await window.higgsflow.getModel(id)
    set((state) => ({ details: { ...state.details, [id]: model } }))
  } catch {
    // Without its description the Node says so, and choosing the Model again retries.
  }
}

/** The first Model of this kind in the user's groups, else the first there is. */
function favourite(kind: Kind): string | null {
  const { groups, models } = get()
  const known = new Map(models.filter((model) => model.kind === kind).map((model) => [model.id, model]))
  return groups.flatMap((group) => group.modelIds).find((id) => known.has(id)) ?? [...known.keys()][0] ?? null
}

export function chooseModel(nodeId: string, modelId: string, group?: ModelGroup): void {
  // Settings belong to the old Model; only the group's own preference is applied.
  updateNode(nodeId, { modelId, settings: {} })
  void loadModel(modelId).then(() => {
    const ratios = get().details[modelId]?.params.find((param) => param.name === 'aspect_ratio')?.enum
    if (group?.aspectRatio && ratios?.includes(group.aspectRatio)) changeSetting(nodeId, 'aspect_ratio', group.aspectRatio)
  })
}

export const addGroup = (): void =>
  set((state) => ({ groups: [...state.groups, { id: newId(), name: 'New group', modelIds: [], aspectRatio: null }] }))
export const updateGroup = (id: string, change: Partial<ModelGroup>): void =>
  set((state) => ({ groups: state.groups.map((group) => (group.id === id ? { ...group, ...change } : group)) }))
export const removeGroup = (id: string): void =>
  set((state) => ({ groups: state.groups.filter((group) => group.id !== id) }))

// Projects

export function addProject(): void {
  const project: Project = { id: newId(), name: 'Untitled project', nodes: [], links: [], results: [] }
  set((state) => ({ projects: [...state.projects, project], projectId: project.id, viewing: null }))
}
export const openProject = (projectId: string): void => set({ projectId, viewing: null })
export const renameProject = (name: string): void => edit(() => ({ name }))

// Nodes and links

const NAMES: Record<Kind, string> = { text: 'Text', image: 'Image', video: 'Video', audio: 'Audio', '3d': '3D' }

export function addNode(kind: Kind, position: { x: number; y: number }, name = NAMES[kind]): BoardNode {
  const node: BoardNode = {
    id: newId(),
    kind,
    name,
    text: '',
    modelId: kind === 'text' ? null : favourite(kind),
    settings: {},
    variants: 1,
    ...position,
  }
  edit((project) => ({ nodes: [...project.nodes, node] }))
  if (node.modelId) void loadModel(node.modelId)
  return node
}

export function updateNode(id: string, change: Partial<BoardNode>): void {
  edit((project) => ({ nodes: project.nodes.map((node) => (node.id === id ? { ...node, ...change } : node)) }))
  set((state) => ({ errors: { ...state.errors, [id]: [] } }))
}

export function changeSetting(id: string, name: string, value: Setting): void {
  const node = currentProject(get()).nodes.find((each) => each.id === id)
  if (node) updateNode(id, { settings: { ...node.settings, [name]: value } })
}

/** Removes Nodes and their Links. Their Assets stay in the project; other Results go to the Trash. */
export function removeNodes(ids: string[]): void {
  edit((project) => ({
    nodes: project.nodes.filter((node) => !ids.includes(node.id)),
    links: project.links.filter((link) => !ids.includes(link.from) && !ids.includes(link.to)),
    results: project.results.map((result) =>
      ids.includes(result.nodeId) && result.status === 'new' ? { ...result, status: 'trashed' } : result,
    ),
  }))
}

const portsOf = (project: Project, node: BoardNode) =>
  inputPorts(node, node.modelId ? get().details[node.modelId] : undefined, project.links)

export function mayLink(fromId: string, toId: string, portId: string): boolean {
  const project = currentProject(get())
  const from = project.nodes.find((node) => node.id === fromId)
  const to = project.nodes.find((node) => node.id === toId)
  if (!from || !to) return false
  return canLink(from, to, portsOf(project, to).find((port) => port.id === portId), project.links)
}

export function linkNodes(fromId: string, toId: string, portId: string): void {
  if (!mayLink(fromId, toId, portId)) return
  edit((project) => {
    const to = project.nodes.find((node) => node.id === toId)!
    const port = portsOf(project, to).find((each) => each.id === portId)!
    return { links: addLink(project.links, { id: newId(), from: fromId, to: toId, port: portId }, port) }
  })
  set((state) => ({ errors: { ...state.errors, [toId]: [] } }))
}

/** Links to whichever Port fits, for when the user dropped a Link on empty space and added a Node there. */
export async function linkToNew(fromId: string, node: BoardNode): Promise<void> {
  if (node.modelId) await loadModel(node.modelId)
  const project = currentProject(get())
  const from = project.nodes.find((each) => each.id === fromId)
  const port = from && defaultPort(portsOf(project, node), from.kind)
  if (port) linkNodes(fromId, node.id, port.id)
}

export const removeLinks = (ids: string[]): void =>
  edit((project) => ({ links: project.links.filter((link) => !ids.includes(link.id)) }))

// Results

export const setStatus = (id: string, status: Result['status']): void =>
  edit((project) => ({ results: project.results.map((result) => (result.id === id ? { ...result, status } : result)) }))

export function generate(node: BoardNode): void {
  const state = get()
  const project = currentProject(state)
  const model = node.modelId ? state.details[node.modelId] : undefined
  if (!model || state.running[node.id]) return
  const errors = problems(project, node, model)
  set({ errors: { ...state.errors, [node.id]: errors } })
  if (errors.length) return

  const params = runParams(project, node, model)
  // Everything is fixed now: the user may go on editing, or switch project, while it runs.
  const made = {
    nodeId: node.id,
    kind: model.kind,
    origin: 'generated' as const,
    status: 'new' as const,
    name: node.name,
    prompt: fullText(project, node),
    modelName: model.name,
    credits: fakeCredits(model.kind, params),
    madeFrom: fingerprint(project, node, model),
  }
  set({ running: { ...state.running, [node.id]: node.variants } })
  setTimeout(() => {
    const results = Array.from({ length: node.variants }, (): Result => {
      const seed = Math.floor(Math.random() * 10_000)
      const src = model.kind === '3d' ? null : fakePicture(model.kind, seed, node.name, String(params.aspect_ratio ?? '16:9'))
      return { ...made, id: newId(), seed, src, createdAt: Date.now() }
    })
    editProject(project.id, (current) => ({ results: [...current.results, ...results] }))
    set((current) => ({ running: { ...current.running, [node.id]: 0 } }))
  }, fakeDelay(model.kind))
}

/** Adds the user's own picture as an Asset. Shrunk, because the prototype keeps it in browser storage. */
export async function addPicture(nodeId: string, file: File): Promise<void> {
  let bitmap: ImageBitmap
  try {
    bitmap = await createImageBitmap(file)
  } catch {
    set((state) => ({ errors: { ...state.errors, [nodeId]: [`"${file.name}" is not a picture this app can open.`] } }))
    return
  }
  const scale = Math.min(1, 640 / Math.max(bitmap.width, bitmap.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(bitmap.width * scale))
  canvas.height = Math.max(1, Math.round(bitmap.height * scale))
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  const result: Result = {
    id: newId(), nodeId, kind: 'image', status: 'kept', origin: 'file', name: file.name,
    src: canvas.toDataURL('image/webp', 0.8), seed: 0, prompt: '', modelName: null, credits: 0, madeFrom: null,
    createdAt: Date.now(),
  }
  edit((project) => ({ results: [...project.results, result] }))
}

/** Puts a copy of an Asset on the board as a Node of its own. */
export function assetToBoard(asset: Result, position: { x: number; y: number }): void {
  const node = addNode(asset.kind, position, asset.name)
  edit((project) => ({ results: [...project.results, { ...asset, id: newId(), nodeId: node.id, origin: 'file', credits: 0 }] }))
}
