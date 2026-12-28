import { fittingMode, isOnlyAbout, missingSettings, ruleMisfits, unsupportedNeed, withFiles, type Misfit } from './combinations'
import { isEmpty, isOfVoice, isSetting } from './params'
import { inputPorts, isLinkedParam, mediaPorts, portLabel, takesAssets } from './ports'
import type { Board, BoardNode, Link, Model, Param, Result, Setting } from './types'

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

/** What the user set. A text that was emptied again is none, unless the Model lists that as one of its values. */
function settingOf(node: BoardNode, param: Param): Setting | undefined {
  const value = isSetting(param) ? node.settings[param.name] : undefined
  return value === '' && param.type === 'string|null' && !param.enum?.includes('') ? undefined : value
}

/**
 * Every parameter value a Run would send. A Node from a Project file can have a setting where the Model takes a file, which would
 * be uploaded: it is left out.
 */
export function runParams(board: Board, node: BoardNode, model: Model): Record<string, unknown> {
  const text = fullText(board, node)
  const assets = linkedAssets(board, node, model)
  const voice: Record<string, unknown> = { voice_id: node.voice?.id ?? null, voice_type: node.voice?.type ?? null }
  const values: Record<string, unknown> = {}
  for (const param of model.params) {
    // Where a prompt can be left out, some rules forbid one, even if nothing is in it.
    if (param.name === 'prompt') values.prompt = text || (param.type.endsWith('|null') ? null : '')
    else if (param.name === 'dialogue') values.dialogue = text ? [{ text, ...voice }] : []
    else if (isOfVoice(param.name)) values[param.name] = voice[param.name]
    else if (isLinkedParam(param.name)) {
      const ids = (assets[param.name] ?? []).map((asset) => asset.id)
      values[param.name] = param.type.startsWith('array') ? ids : (ids[0] ?? null)
    } else values[param.name] = settingOf(node, param) ?? param.default
  }
  return node.settings.mode === undefined && 'mode' in values ? { ...values, mode: fittingMode(model, values) } : values
}

/** How many files are in each Port of the Node. A Link from a Node with nothing kept counts as one that will be there. */
function filesInPorts(board: Board, node: BoardNode, model: Model): Record<string, number> {
  const assets = linkedAssets(board, node, model)
  const waiting = waitingLinks(board, node)
  return Object.fromEntries(mediaPorts(model).map(({ id, many }) => {
    const count = (assets[id]?.length ?? 0) + waiting.filter(({ link }) => link.port === id).length
    return [id, many ? count : Math.min(1, count)]
  }))
}

/** The Links into the Node that lead from one with nothing kept yet. */
const waitingLinks = (board: Board, node: BoardNode): { link: Link; from: BoardNode }[] =>
  board.links.filter((link) => link.to === node.id).flatMap((link) => {
    const from = byId(board, link.from)
    return from && from.kind !== 'text' && !assetsOf(board, from.id).length ? [{ link, from }] : []
  })

/** The mode to show on the Node. It already fits Links from Nodes with nothing kept, for which nothing would be sent yet. */
export function plannedMode(board: Board, node: BoardNode, model: Model): unknown {
  const values = runParams(board, node, model)
  return node.settings.mode === undefined ? fittingMode(model, withFiles(model, values, filesInPorts(board, node, model))) : values.mode
}

/** Links and Assets the Node's current Model cannot use. */
const unsupportedLinks = (board: Board, node: BoardNode, model: Model): string[] =>
  inputPorts(node, model, board.links)
    .filter((port) => port.unsupported)
    .map((port) => `${model.name} has no "${port.label}" input. Remove what is in it or choose another model.`)

/** Said when a Result that only stands for a picture, video, sound or 3D model is to be used like one. */
export const onlyPractice = (name: string): string =>
  `"${name}" is only a placeholder from practice, which HiggsFlow does not send to Higgsfield. Use a real one in its place.`

/** The same for everything that reaches the Ports of the Node. */
export const practiceInPorts = (board: Board, node: BoardNode, model: Model): string[] =>
  [...new Set(Object.values(linkedAssets(board, node, model)).flat().flatMap(({ practice, name }) => (practice ? [onlyPractice(name)] : [])))]

/** 3D models of the user's own that are in a Port. The help of the CLI names what it uploads: pictures, videos, sounds and documents. */
const notUploadable = (board: Board, node: BoardNode, model: Model): string[] =>
  Object.values(linkedAssets(board, node, model)).flat()
    .filter(({ kind, origin, jobId, practice }) => kind === '3d' && origin === 'file' && !jobId && !practice)
    .map(({ name }) => `"${name}" is a file of your own, and Higgsfield’s CLI cannot upload 3D models. Use one that Higgsfield generated.`)

/** What speaks against the values of a Run: its Model as a whole, or rules of it. */
function against(board: Board, node: BoardNode, model: Model): { never: string | null; rules: Misfit[] } {
  const values = runParams(board, node, model)
  const never = unsupportedNeed(model, values)
  return { never, rules: never ? [] : ruleMisfits(model, values, filesInPorts(board, node, model), node.settings.mode !== undefined) }
}

/** What the Model does not take, whatever else is still missing. Shown at once, unlike the other problems. */
export function misfits(board: Board, node: BoardNode, model: Model): string[] {
  const { never, rules } = against(board, node, model)
  return [...unsupportedLinks(board, node, model), ...notUploadable(board, node, model), ...(never ? [never] : rules.filter(({ isWrong }) => isWrong).map(({ message }) => message))]
}

/** Why the Node cannot generate now, in words for the user. Empty when it can. */
export function problems(board: Board, node: BoardNode, model: Model): string[] {
  const { never, rules } = against(board, node, model)
  const found = [...unsupportedLinks(board, node, model), ...notUploadable(board, node, model)]
  if (never) return [...found, never]
  for (const { from } of waitingLinks(board, node)) found.push(`Keep a result in "${from.name}" first.`)
  found.push(...practiceInPorts(board, node, model))
  const values = runParams(board, node, model)
  const files = filesInPorts(board, node, model)
  const missing = model.params.filter(({ name, required }) => required && isLinkedParam(name) && isEmpty(values[name]) && !files[name]).map(({ name }) => name)
  for (const name of missing) found.push(takesAssets(name) ? `Add: ${portLabel(name)}.` : 'Write a prompt or link a text.')
  const settings = missingSettings(model, values, node.voice)
  if (settings) found.push(settings)
  // Some Models have a rule for what they also mark as required.
  for (const { names, message } of rules) if (!isOnlyAbout(names, new Set(missing))) found.push(message)
  return [...new Set(found)]
}

/** Said when a Run needs a file that is not there. */
export const missingFile = (file: string): string =>
  `The file "${file}" is missing from the folder of this Project. Put it back, or use another Asset.`

/** Identifies the inputs of a Run, so that a later change to any of them can be noticed. */
export const fingerprint = (board: Board, node: BoardNode, model: Model): string =>
  JSON.stringify([model.id, runParams(board, node, model)])

/**
 * Whether these are the inputs something was made from. Higgsfield may list the settings of a Model in another order than then, or
 * new ones: nobody changed those that are as the Model gives them.
 */
export function isMadeFrom(madeFrom: string, model: Model, values: Record<string, unknown>): boolean {
  const [modelId, then] = JSON.parse(madeFrom) as [string, Record<string, unknown>]
  const same = (one: unknown, other: unknown) => JSON.stringify(one) === JSON.stringify(other)
  const isUntouched = (name: string) => isEmpty(values[name]) || same(values[name], model.params.find((param) => param.name === name)?.default)
  return modelId === model.id
    && Object.keys({ ...then, ...values }).every((name) => same(then[name], values[name]) || (!(name in then) && isUntouched(name)))
}

type MaybeMadeFromAnother = Result & { cameFrom?: { resultId: string } | null }

/** The Result that this one was upscaled from or lost its background from, in the end, perhaps in several steps. Itself, if it was not. */
function originalOf(results: MaybeMadeFromAnother[], result: MaybeMadeFromAnother): Result {
  const seen = new Set<MaybeMadeFromAnother>()
  for (let at: MaybeMadeFromAnother = result; ;) {
    seen.add(at)
    const { origin, cameFrom } = at
    const from = origin === 'generated' && cameFrom ? results.find(({ id }) => id === cameFrom.resultId) : undefined
    if (!from || seen.has(from)) return at
    at = from
  }
}

/**
 * Outdated: the inputs have changed since the newest generated Result that is not in the Trash. One that was upscaled or lost its background stands
 * for its original, whenever that was done: it was made from the same inputs.
 */
export function isOutdated(board: Board, node: BoardNode, model: Model): boolean {
  const originals = new Set(board.results.flatMap((result) => (
    result.nodeId === node.id && result.origin === 'generated' && result.status !== 'trashed' ? [originalOf(board.results, result)] : []
  )))
  const newest = board.results.findLast((result) => result.origin === 'generated' && originals.has(result))
  return newest !== undefined && (newest.madeFrom === null || !isMadeFrom(newest.madeFrom, model, runParams(board, node, model)))
}
