import { inputPorts, isLinkedParam } from './ports'
import { brokenRules } from './rules'
import type { Board, BoardNode, Model, Param, Result, Setting } from './types'

const byId = (board: Board, id: string): BoardNode | undefined => board.nodes.find((node) => node.id === id)

/** The texts linked to the Node, in the order they were linked, and which Node each came from. */
export const passedDown = (board: Board, node: BoardNode): { from: BoardNode; text: string }[] =>
  board.links
    .filter((link) => link.to === node.id)
    .flatMap((link) => {
      const from = byId(board, link.from)
      const text = from?.kind === 'text' ? fullText(board, from) : ''
      return from && text ? [{ from, text }] : []
    })

/** The Node's own text after everything passed down to it. */
export const fullText = (board: Board, node: BoardNode): string =>
  [...passedDown(board, node).map(({ text }) => text), node.text.trim()].filter(Boolean).join('\n\n')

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

/** Parameters shown as settings: single values that no Link fills. */
export const settingParams = (model: Model): Param[] =>
  model.params.filter(
    (param) => !isLinkedParam(param.name) && param.name !== 'folder_id' && !/^(array|object)/.test(param.type),
  )

/** Every parameter value a Run would send. */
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
    } else values[param.name] = node.settings[param.name] ?? param.default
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
