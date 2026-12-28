import { inputPorts, isLinkedParam } from './ports'
import { brokenRules } from './rules'
import type { Board, BoardNode, Model, Param, Result, Setting } from './types'

const byId = (board: Board, id: string): BoardNode | undefined => board.nodes.find((node) => node.id === id)

const BETWEEN_TEXTS = '\n\n'

/**
 * Works something out for Nodes from what is worked out for the Text Nodes linked to them. Each Node is done once, after those
 * that lead to it: there can be more ways through the Links than anybody could follow. Gives it for all Nodes on the way.
 */
function alongTexts<Made>(board: Pick<Board, 'nodes' | 'links'>, goals: BoardNode[], make: (node: BoardNode, linked: Made[]) => Made): Map<string, Made> {
  const nodes = new Map(board.nodes.map((node) => [node.id, node]))
  const into = Map.groupBy(board.links, (link) => link.to)
  const textsInto = (node: BoardNode) => (into.get(node.id) ?? []).flatMap((link) => {
    const from = nodes.get(link.from)
    return from?.kind === 'text' ? [from] : []
  })
  const made = new Map<string, Made>()
  const begun = new Set<string>()
  const left = [...goals]
  for (let node = left.at(-1); node; node = left.at(-1)) {
    if (!begun.has(node.id)) {
      begun.add(node.id)
      for (const from of textsInto(node)) if (!begun.has(from.id)) left.push(from)
      continue
    }
    left.pop()
    // One that is missing would be part of a loop, which no Board has.
    if (!made.has(node.id)) made.set(node.id, make(node, textsInto(node).flatMap(({ id }) => (made.has(id) ? [made.get(id)!] : []))))
  }
  return made
}

const textsUpTo = (board: Board, node: BoardNode): Map<string, string> =>
  alongTexts<string>(board, [node], ({ text }, linked) => [...linked, text.trim()].filter(Boolean).join(BETWEEN_TEXTS))

/** The texts linked to the Node, in the order they were linked, and which Node each came from. */
export function passedDown(board: Board, node: BoardNode): { from: BoardNode; text: string }[] {
  const texts = textsUpTo(board, node)
  return board.links
    .filter((link) => link.to === node.id)
    .flatMap((link) => {
      const from = byId(board, link.from)
      const text = from?.kind === 'text' ? texts.get(from.id) : ''
      return from && text ? [{ from, text }] : []
    })
}

/** The Node's own text after everything passed down to it. */
export const fullText = (board: Board, node: BoardNode): string => textsUpTo(board, node).get(node.id)!

/** More than a film script has. Each layer of Links can double a text, so without a limit a few dozen Nodes would stop the app. */
export const LONGEST_TEXT = 250_000

/** How long the full text of each Node is, without making it. */
const textLengths = (board: Pick<Board, 'nodes' | 'links'>): Map<string, number> =>
  alongTexts<number>(board, board.nodes, ({ text }, linked) => {
    const lengths = [...linked, text.trim().length].filter(Boolean)
    return lengths.reduce((sum, length) => sum + length, 0) + BETWEEN_TEXTS.length * Math.max(0, lengths.length - 1)
  })

/**
 * A Node whose full text is too long, if there is one. With the Board as it was `before`, only one whose text has become longer:
 * a text that is too long already may still be made shorter.
 */
export function tooLong(board: Pick<Board, 'nodes' | 'links'>, before?: Pick<Board, 'nodes' | 'links'>): BoardNode | undefined {
  const lengths = textLengths(board)
  const long = board.nodes.filter(({ id }) => lengths.get(id)! > LONGEST_TEXT)
  if (!long.length || !before) return long[0]
  const were = textLengths(before)
  return long.find(({ id }) => lengths.get(id)! > (were.get(id) ?? 0))
}

export const assetsOf = (board: Board, nodeId: string): Result[] =>
  board.results.filter((result) => result.nodeId === nodeId && result.status === 'kept')

const attachedAssets = (board: Board, node: BoardNode, port: string): Result[] =>
  (node.attached?.[port] ?? []).flatMap(
    (id) => board.results.find((result) => result.id === id && result.status === 'kept') ?? [],
  )

/** The Assets that reach each Port, linked ones first. A Port that takes one file gets the newest. */
export function linkedAssets(board: Board, node: BoardNode, model: Model): Record<string, Result[]> {
  const assets: Record<string, Result[]> = {}
  for (const port of inputPorts(node, model, board.links)) {
    if (port.kind === 'text' || port.unsupported) continue
    const found = board.links
      .filter((link) => link.to === node.id && link.port === port.id)
      .flatMap((link) => assetsOf(board, link.from))
    for (const asset of attachedAssets(board, node, port.id)) if (!found.includes(asset)) found.push(asset)
    if (found.length) assets[port.id] = port.many ? found : found.slice(-1)
  }
  return assets
}

const isSetting = ({ name, type }: Param): boolean => !isLinkedParam(name) && name !== 'folder_id' && !/^(array|object)/.test(type)

/** Parameters shown as settings: single values that no Link fills. */
export const settingParams = (model: Model): Param[] => model.params.filter(isSetting)

/**
 * Every parameter value a Run would send. A Node from a Project file can have a setting where the Model takes a file, which would
 * be uploaded: it is left out.
 */
export function runParams(board: Board, node: BoardNode, model: Model): Record<string, unknown> {
  const text = fullText(board, node)
  const assets = linkedAssets(board, node, model)
  const values: Record<string, unknown> = {}
  for (const param of model.params) {
    if (param.name === 'prompt') values.prompt = text
    else if (param.name === 'dialogue') values.dialogue = text ? [text] : []
    else if (isLinkedParam(param.name)) {
      const ids = (assets[param.name] ?? []).map((asset) => asset.id)
      values[param.name] = param.type.startsWith('array') ? ids : (ids[0] ?? null)
    } else values[param.name] = (isSetting(param) ? node.settings[param.name] : undefined) ?? param.default
  }
  return withFittingMode(node, model, values)
}

/**
 * Some Models have a `mode` that only says which inputs are linked, such as `text-to-video`.
 * Unless the user set it, follow the Links instead of making them keep the two in step.
 */
function withFittingMode(node: BoardNode, model: Model, values: Record<string, unknown>): Record<string, unknown> {
  const modes = model.params.find((param) => param.name === 'mode')?.enum
  if (!modes || node.settings.mode !== undefined) return values
  const broken = (mode: Setting) => brokenRules(model, { ...values, mode }).length
  let best = values.mode as Setting
  for (const mode of modes) if (broken(mode) < broken(best)) best = mode
  return { ...values, mode: best }
}

/** Links and Assets the Node's current Model cannot use. Shown at once, unlike the other problems. */
export const unsupportedLinks = (board: Board, node: BoardNode, model: Model): string[] =>
  inputPorts(node, model, board.links)
    .filter((port) => port.unsupported)
    .map((port) => `${model.name} has no "${port.label}" input. Remove what is in it or choose another model.`)

/** Why the Node cannot generate now, in words for the user. Empty when it can. */
export function problems(board: Board, node: BoardNode, model: Model): string[] {
  const found = unsupportedLinks(board, node, model)
  const ports = inputPorts(node, model, board.links)
  for (const link of board.links.filter((link) => link.to === node.id)) {
    const from = byId(board, link.from)
    if (from && from.kind !== 'text' && !assetsOf(board, from.id).length) {
      found.push(`Keep a result in "${from.name}" first.`)
    }
  }
  const values = runParams(board, node, model)
  const labels = new Map(ports.map((port) => [port.id, port.label]))
  for (const param of model.params.filter((param) => param.required)) {
    const value = values[param.name]
    if (value === null || value === undefined || value === '' || (Array.isArray(value) && !value.length)) {
      found.push(param.name === 'prompt' ? 'Write a prompt or link a text.' : `Add: ${labels.get(param.name) ?? label(param.name)}.`)
    }
  }
  return [...new Set([...found, ...brokenRules(model, values)])]
}

/** Said when a Run needs a file that is not there. */
export const missingFile = (asset: Pick<Result, 'file' | 'name'>): string =>
  `The file "${asset.file ?? asset.name}" is missing from the folder of this Project. Put it back, or use another Asset.`

/** Identifies the inputs of a Run, so that a later change to any of them can be noticed. */
export const fingerprint = (board: Board, node: BoardNode, model: Model): string =>
  JSON.stringify([model.id, runParams(board, node, model)])

/** Outdated: the inputs have changed since the newest generated Result that is not in the Trash. */
export function isOutdated(board: Board, node: BoardNode, model: Model): boolean {
  const newest = board.results.findLast(
    (result) => result.nodeId === node.id && result.origin === 'generated' && result.status !== 'trashed',
  )
  return newest !== undefined && newest.madeFrom !== fingerprint(board, node, model)
}

export const label = (name: string): string => name.replaceAll('_', ' ')
