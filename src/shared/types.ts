/** The words used here are defined in GLOSSARY.md. */

export const KINDS = ['text', 'image', 'video', 'audio', '3d'] as const
export type Kind = (typeof KINDS)[number]
export type MediaKind = Exclude<Kind, 'text'>

export interface ModelSummary {
  id: string
  name: string
  kind: MediaKind
}

export interface Param {
  name: string
  /** As the CLI reports it, for example `string`, `integer|null`, `array`. */
  type: string
  default: unknown
  required: boolean
  enum?: (string | number)[]
}

/** A CEL expression over `params` that must be true, and what to say when it is not. */
export interface Rule {
  cel: string
  message: string
}

export interface Model extends ModelSummary {
  params: Param[]
  rules: Rule[]
}

export type Setting = string | number | boolean

/** Somebody who can speak a text: built into Higgsfield, or cloned by the user there. */
export interface Voice {
  id: string
  name: string
  /** What Higgsfield calls its kind: `preset` for a built-in one, `element` for a cloned one. Models ask for it beside the id. */
  type: string
}

export interface BoardNode {
  id: string
  kind: Kind
  name: string
  /** The text of a Text node, or a media node's own prompt. */
  text: string
  modelId: string | null
  /** Only what the user changed; everything else follows the Model's defaults. */
  settings: Record<string, Setting>
  /** Who speaks its text. It stays when the Model changes, also to one that takes none. */
  voice: Voice | null
  variants: number
  /** Assets put straight into a Port, without a Link: Result ids by Port. */
  attached?: Record<string, string[]>
  x: number
  y: number
}

export interface Link {
  id: string
  from: string
  to: string
  /** The Port on `to`, named after the Model parameter it fills. */
  port: string
}

export interface Result {
  id: string
  nodeId: string
  kind: MediaKind
  status: 'new' | 'kept' | 'trashed'
  origin: 'generated' | 'file'
  /** The Job that brought it, also for a copy of it. None for a file of the user's own. */
  jobId?: string | null
  name: string
  /** Where its file is in the Project's folder. The window asks for it by the id of the Result. */
  file: string | null
  /**
   * The other files that belong to it, also from the Project's folder. Then `file` is the one to show, and all are in a folder of
   * their own: "Robot/scene.gltf" with "Robot/textures/wood.png". Empty for a Result of one file.
   */
  parts: string[]
  /** Whether it is a placeholder, made before Higgsfield generated, or a copy of one. */
  practice: boolean
  /** What stands for a 3D model is drawn from it. */
  seed: number
  prompt: string
  modelName: string | null
  credits: number
  /** The inputs it was made from, to tell when a Node has become Outdated. */
  madeFrom: string | null
  createdAt: number
}

export interface Board {
  nodes: BoardNode[]
  links: Link[]
  results: Result[]
}

export interface Project extends Board {
  id: string
  name: string
}

export interface ModelGroup {
  id: string
  name: string
  modelIds: string[]
  /** Used when a Model is chosen through this group, if the Model offers it. */
  aspectRatio: string | null
}
