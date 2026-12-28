import type { BoardNode, Kind, Link, Model } from './types'

export interface Port {
  id: string
  label: string
  kind: Kind
  /** Takes several Links; otherwise a new Link replaces the old one. */
  many: boolean
  /** Still in use, but the Node's current Model does not have it. */
  unsupported?: boolean
}

/**
 * Model parameters that are filled by Links, in the order they are shown. A map, because the names that are looked up come from
 * files and Agents too, and an object also has names such as "constructor". Whoever adds one raises the version of Project files.
 */
const LINKED_PARAMS: ReadonlyMap<string, Omit<Port, 'id'>> = new Map(Object.entries({
  prompt: { label: 'prompt', kind: 'text', many: true },
  dialogue: { label: 'prompt', kind: 'text', many: true },
  image_references: { label: 'image references', kind: 'image', many: true },
  character_images: { label: 'character images', kind: 'image', many: true },
  start_image: { label: 'first frame', kind: 'image', many: false },
  end_image: { label: 'last frame', kind: 'image', many: false },
  location_image: { label: 'location image', kind: 'image', many: false },
  video: { label: 'video', kind: 'video', many: false },
  input_video: { label: 'input video', kind: 'video', many: false },
  video_references: { label: 'video references', kind: 'video', many: true },
  audio_references: { label: 'audio references', kind: 'audio', many: true },
  model_url: { label: '3D model', kind: '3d', many: false },
} satisfies Record<string, Omit<Port, 'id'>>))

const TEXT_PORT: Port = { id: 'text', label: 'text', kind: 'text', many: true }

/**
 * The Port that fills this parameter. The text of a Node is one Port, whether its Model wants it as a prompt or as a dialogue, so
 * that a linked text is still spoken when the Model changes.
 */
export const portOfParam = (name: string): string => (LINKED_PARAMS.get(name)?.kind === 'text' ? 'prompt' : name)

/** Whether a Port of this name takes several Links or Assets, on whichever Model. */
export const takesMany = (port: string): boolean => LINKED_PARAMS.get(port)?.many ?? true

export const isLinkedParam = (name: string): boolean => LINKED_PARAMS.has(name)

/** Whether this parameter is a Port that takes the files of Assets. */
export const takesAssets = (name: string): boolean => isLinkedParam(name) && LINKED_PARAMS.get(name)!.kind !== 'text'

/** What a Port of this name is called on every Node. */
export const portLabel = (name: string): string | undefined => LINKED_PARAMS.get(name)?.label

/** Whether any Node could have a Port of this name. */
export const isPortName = (name: string): boolean => name === TEXT_PORT.id || isLinkedParam(name)

/** Every Port for media with nothing in it, by the name of the parameter. */
export const EMPTY_PORTS: Readonly<Record<string, null | []>> = Object.fromEntries(
  [...LINKED_PARAMS].flatMap(([name, { kind, many }]) => (kind === 'text' ? [] : [[name, many ? [] : null]])),
)

/** The Ports a Model gives every Node. */
export const modelPorts = (model: Model): Port[] => {
  const names = new Set(model.params.map((param) => param.name))
  const ports = [...LINKED_PARAMS].flatMap(([name, port]) => (names.has(name) ? [{ id: portOfParam(name), ...port }] : []))
  return ports.filter(({ id }, index) => ports.findIndex((port) => port.id === id) === index)
}

/** The Ports of a Model that take Assets. */
export const mediaPorts = (model: Model): Port[] => modelPorts(model).filter(({ kind }) => kind !== 'text')

/** The Ports a Node offers now, plus any still in use that its Model no longer supports. */
export function inputPorts(node: BoardNode, model: Model | undefined, links: Link[]): Port[] {
  if (node.kind === 'text') return [TEXT_PORT]
  if (!model) return []
  const ports = modelPorts(model)
  const offered = new Set(ports.map((port) => port.id))
  const linked = links.filter((link) => link.to === node.id).map((link) => link.port)
  const attached = Object.entries(node.attached ?? {}).flatMap(([id, assets]) => (assets.length ? [id] : []))
  for (const id of [...linked, ...attached]) {
    if (offered.has(id)) continue
    offered.add(id)
    ports.push({ id, ...(LINKED_PARAMS.get(id) ?? { label: id, kind: 'text', many: true }), unsupported: true })
  }
  return ports
}

/** Where a Link of this kind goes when the user did not aim at a Port: references before frames. */
export const defaultPort = (ports: Port[], kind: Kind): Port | undefined =>
  ports.find((port) => port.kind === kind && !port.unsupported)

/** Whether something passes along the Links from one Node to another. */
export function reaches(links: Pick<Link, 'from' | 'to'>[], start: string, goal: string): boolean {
  const queue = [start]
  const seen = new Set<string>()
  for (let id = queue.pop(); id !== undefined; id = queue.pop()) {
    if (id === goal) return true
    if (seen.has(id)) continue
    seen.add(id)
    queue.push(...links.filter((link) => link.from === id).map((link) => link.to))
  }
  return false
}

/**
 * The place a Link or an Asset has in a Port, for everybody who has to know that no two are in the same one: a Port that takes one file has
 * one place for all, and any other one for each Node or Result, which can be in it once.
 */
export function placeInPort(held: { from: string; to: string; port: string } | { nodeId: string; port: string; resultId: string }): string {
  const [nodeId, gives] = 'to' in held ? [held.to, held.from] : [held.nodeId, held.resultId]
  return JSON.stringify(takesMany(held.port) ? [nodeId, held.port, gives] : [nodeId, held.port])
}

export function canLink(from: BoardNode, to: BoardNode, port: Port | undefined, links: Link[]): boolean {
  if (!port || port.unsupported || port.kind !== from.kind) return false
  if (links.some((link) => link.from === from.id && link.to === to.id && link.port === port.id)) return false
  return !reaches(links, to.id, from.id) // no loops, and no Link from a Node to itself
}

export function addLink(links: Link[], link: Link, port: Port): Link[] {
  const kept = port.many ? links : links.filter((other) => !(other.to === link.to && other.port === link.port))
  return [...kept, link]
}
