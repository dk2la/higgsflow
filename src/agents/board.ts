import { z } from 'zod'
import { Refusal } from '../core'
import { isOutdated, linkedAssets, missingFile, passedDown, plannedMode, problems, runParams } from '../shared/board'
import { boardOf, type BoardOfRows } from '../shared/boardOf'
import type { Rows, Snapshot } from '../shared/changes'
import { describedModel } from '../shared/models'
import { settingParams, takesVoice } from '../shared/params'
import { inputPorts, type Port } from '../shared/ports'
import { taskOf, type Task } from '../shared/resultRuns'
import { heldUp, lackingOf, ONLY_USER_SETTLES, unfinished, unfinishedWork, unsettled, waitingResults, workOnResults } from '../shared/runs'
import type { Kind, Model } from '../shared/types'
import { missingVoiceOf, nameOfVoice } from '../shared/voices'
import { findProject, projectHead, projectId } from './projects'
import { bytesOf, listed, MOST_BYTES, named, nameOf, partOf, Room, shorten } from './size'
import { defineReading, goOnFrom, type CoreForAgents } from './tool'

type Node = BoardOfRows['nodes'][number]
type Link = BoardOfRows['links'][number]
type Result = BoardOfRows['results'][number]

/** A Project as it is now, with what it takes to describe it. */
interface Look {
  project: ReturnType<typeof projectHead>
  board: BoardOfRows
  runs: Rows['runs'][]
  jobs: Rows['jobs'][]
  models: Map<string, Rows['models']>
  voices: Rows['voices'][]
  /** The files that are not there, by Result. */
  missing: ReadonlyMap<string, string[]>
  notYet: CoreForAgents['notYet']
}

/** `find` says which Project, or why there is none. */
async function lookAt(core: CoreForAgents, find: (snapshot: Snapshot) => string): Promise<Look> {
  const snapshot = await core.snapshot()
  const { rows } = snapshot
  const id = find(snapshot)
  return {
    project: projectHead(snapshot, findProject(snapshot, id)),
    board: boardOf(rows, id),
    runs: rows.runs.filter((run) => run.projectId === id),
    jobs: rows.jobs.filter((job) => job.projectId === id),
    models: new Map(rows.models.map((model) => [model.id, model])),
    voices: rows.voices,
    missing: new Map((await core.missingFiles(id)).map(({ resultId, files }) => [resultId, files])),
    notYet: core.notYet,
  }
}

const nodeIn = ({ board }: Look, id: string) => named(board.nodes.find((node) => node.id === id)!)

const ONE: Record<Kind, string> = { text: 'one text', image: 'one image', video: 'one video', audio: 'one sound', '3d': 'one 3D file' }
const SEVERAL: Record<Kind, string> = { text: 'several texts', image: 'several images', video: 'several videos', audio: 'several sounds', '3d': 'several 3D files' }
const takes = ({ label, kind, many, unsupported }: Port) =>
  `${label}, ${unsupported ? 'which this Model does not take' : (many ? SEVERAL : ONE)[kind]}`
export const portsOf = (ports: Port[]) => Object.fromEntries(ports.map((port) => [port.id, takes(port)]))

/** What keeps the Node from generating, in the words the user would see. */
function wrong({ board, models, voices, missing, notYet }: Look, node: Node, model: Model | null): string[] {
  if (node.kind === 'text') return []
  if (!node.modelId) return ['Choose a Model first.']
  if (!model) {
    const name = nameOf(models.get(node.modelId) ?? { name: node.modelId })
    return [`What ${name} takes is not known yet, because HiggsFlow has not read it from Higgsfield. So the Ports and other problems of this Node are not known either.`]
  }
  const gone = Object.values(linkedAssets(board, node, model)).flat().flatMap(({ id }) => missing.get(id) ?? [])
  const noVoice = missingVoiceOf(node, model, voices)
  const later = notYet({ model, settings: runParams(board, node, model), name: node.name })
  return [...new Set([
    ...problems(board, node, model), ...gone.map(missingFile), ...(noVoice ? [noVoice] : []), ...(later ? [later] : []),
  ])]
}

/** What a Run works on, or a Result was made from by one. A Project file may hold the one without the other. */
function originalOf({ board }: Look, resultId: string) {
  const original = board.results.find(({ id }) => id === resultId)
  return original ? named(original) : 'a Result that is gone'
}

/** What the forms of a Node have in common. */
function basics(look: Look, node: Node) {
  const { board, runs, jobs, models } = look
  const model = describedModel(node.modelId ? models.get(node.modelId) : null)
  const generating = waitingResults(runs, jobs, node.id)
  const held = heldUp(runs.filter(({ nodeId }) => nodeId === node.id), jobs)
  const lastRun = unfinished(runs, jobs, board.results, node.id)
  const unclear = unsettled(runs, jobs, node.id)
  const ofNode = runs.filter((run) => run.nodeId === node.id && run.resultId === null)
  const works = workOnResults(runs, jobs, (run) => run.nodeId === node.id)
  const notDone = unfinishedWork(runs, jobs, board.results).filter(({ run }) => run.nodeId === node.id)
  // What goes on comes before what is over, and that before what the user has to settle.
  const run = generating === null ? (lastRun ? ofNode.at(-1) : unclear.at(-1)?.run) : ofNode.find(({ state }) => state === 'running')
  return {
    model,
    /** Newest first. */
    results: board.results.filter((result) => result.nodeId === node.id).toReversed(),
    problems: wrong(look, node, model),
    /** How many Results only the user can settle. */
    unclear: unclear.reduce((count, { jobs }) => count + jobs.length, 0),
    state: {
      ...(generating !== null && { generating }),
      ...(held && { heldUp: held }),
      ...(generating === null && model && isOutdated(board, node, model) && { outdated: true }),
      ...(lastRun && { lastRun }),
      ...(unclear.length && { unclear: `${unclear.map(({ says }) => says).join(' ')} ${ONLY_USER_SETTLES}` }),
      // For whoever wants to wait for it, or to know why something did not arrive.
      ...(run && { run: run.id }),
      ...listed('workOnResults', works, 1000, ({ run: { id, resultId }, task }) => ({ run: id, action: task, result: originalOf(look, resultId!) })),
      ...listed('workNotDone', notDone, 1000, ({ says }) => shorten(says, 600)),
    },
  }
}

const settingsIn = (field: string, settings: Record<string, unknown>, bytes: number) => {
  const { shown } = new Room(bytes).fill(Object.entries(settings), ([name, value]) => [name, typeof value === 'string' ? shorten(value, 200) : value] as const)
  return shown.length ? { [field]: Object.fromEntries(shown) } : {}
}
const sentences = (reasons: string[], bytes: number) => listed('problems', reasons, bytes, (reason) => shorten(reason, 400))
const putInPorts = (look: Look, node: Node, bytes: number) =>
  listed('putInPorts', Object.entries(node.attached ?? {}).flatMap(([port, ids]) => ids.map((id) => ({ port, id }))), bytes, ({ port, id }) => ({
    port, ...named(look.board.results.find((result) => result.id === id)!),
  }))
function lookOf(look: Look, result: Result) {
  const lacking = lackingOf(result, look.jobs)
  return {
    ...named(result), status: result.status, ...(look.missing.has(result.id) && { fileMissing: true }),
    ...(lacking && { incomplete: shorten(lacking, 400) }),
  }
}

/** What an answer says of a Result that was upscaled or lost its background. */
const MADE_FROM: Record<Task, string> = { upscale_result: 'upscaledFrom', remove_background: 'backgroundRemovedFrom' }

/** What a Result was made out of, which may be gone. Nothing for one that was made from what its Node holds. */
function sourceOf(look: Look, { cameFrom, origin, modelId }: Result) {
  if (!cameFrom) return origin === 'file' ? { origin: 'a file of the user' } : {}
  const { resultId, moment, view } = cameFrom
  const source = look.board.results.find(({ id }) => id === resultId)
  if (!view && moment === undefined) return { [MADE_FROM[taskOf(modelId ?? '')]]: originalOf(look, resultId) }
  if (view) return { origin: 'a view of a 3D model', ...(source && { model3d: named(source) }), view }
  return { origin: 'a frame of a video', ...(source && { video: named(source) }), moment }
}

/** What a Node is, without its texts and lists. */
const headOf = (look: Look, node: Node, model: Model | null) => ({
  ...named(node), kind: node.kind, x: node.x, y: node.y,
  ...(node.modelId && { model: { id: shorten(node.modelId, 120), name: nameOf(look.models.get(node.modelId) ?? { name: node.modelId }) } }),
  ...(node.voice && model && takesVoice(model) && { voice: named({ id: node.voice.id, name: nameOfVoice(node.voice, look.voices) }) }),
  ...(node.kind !== 'text' && { variants: node.variants }),
  ...((node.kind === 'text' || model) && { ports: portsOf(inputPorts(node, model ?? undefined, look.board.links)) }),
})

/** How many of the newest Results the Board shows on a Node. */
const NEWEST = 4

function wholeNode(look: Look, node: Node) {
  const { model, results, problems, state } = basics(look, node)
  const there = results.filter(({ status }) => status !== 'trashed')
  return {
    ...headOf(look, node, model),
    ...(node.text && { text: shorten(node.text, 400) }),
    ...settingsIn('changedSettings', node.settings, 500),
    ...putInPorts(look, node, 500),
    ...(there.length && { results: there.slice(0, NEWEST).map((result) => lookOf(look, result)) }),
    ...(there.length > NEWEST && { moreResults: there.length - NEWEST }),
    ...(results.length > there.length && { trashed: results.length - there.length }),
    ...state,
    ...sentences(problems, 800),
  }
}

const wholeLink = (look: Look, { id, from, to, port }: Link) => ({ id, from: nodeIn(look, from), to: nodeIn(look, to), port })

function shortNode(look: Look, node: Node) {
  const { results, problems, state, unclear } = basics(look, node)
  const count = (status: Result['status']) => results.filter((result) => result.status === status).length
  const amounts = Object.entries({ new: count('new'), kept: count('kept') }).filter(([, amount]) => amount)
  return {
    ...named(node), kind: node.kind,
    ...listed('gets', look.board.links.filter((link) => link.to === node.id), 300, ({ from, port }) => `${shorten(nodeIn(look, from).name, 60)} > ${port}`),
    ...(amounts.length && { results: Object.fromEntries(amounts) }),
    ...('generating' in state && { generating: state.generating }),
    ...('outdated' in state && { outdated: true }),
    ...(unclear && { unclear }),
    ...(problems.length && { problems: problems.length }),
  }
}

type Form = 'full' | 'short'

/** One part of a Board: Nodes in their order, then in the full form the Links. */
function partOfBoard(look: Look, form: Form, from: number) {
  const { nodes, links } = look.board
  const things = [...nodes.map((node) => ({ node, link: null })), ...(form === 'full' ? links.map((link) => ({ node: null, link })) : [])]
  const { shown, next } = new Room(MOST_BYTES - bytesOf(look.project) - 500).fill(things, ({ node, link }) => (
    node ? { node: form === 'full' ? wholeNode(look, node) : shortNode(look, node) } : { link: wholeLink(look, link) }
  ), from)
  return {
    next,
    answer: {
      project: look.project,
      ...(form === 'short' && { form: 'This is the short form. read_node gives everything about one Node.' }),
      nodes: shown.flatMap(({ node }) => node ?? []),
      ...(form === 'full' && { links: shown.flatMap(({ link }) => link ?? []) }),
      ...(next !== null && { more: `${things.length - next} of ${things.length} ${form === 'full' ? 'Nodes and Links' : 'Nodes'} are missing here. Ask again with form "${form}" and from ${next}.` }),
    },
  }
}

export const readBoard = defineReading({
  name: 'read_board',
  description: `Reads the Board of a Project: its Nodes with their Models, Ports, newest Results and what keeps them from generating, and its Links. A Result with the status "kept" is an Asset, and only Assets reach a Port. Long texts are shortened; read_node gives them in full. A large Board comes in its short form, which only says what each Node gets and how it stands.`,
  input: z.strictObject({
    projectId,
    form: z.enum(['full', 'short']).optional().describe('Left out, it is "full" if all of the Board fits into one answer, else "short".'),
    from: goOnFrom.optional(),
  }),
  async read({ projectId: id, form, from = 0 }, core) {
    const look = await lookAt(core, (snapshot) => findProject(snapshot, id).id)
    if (form) return partOfBoard(look, form, from).answer
    const { answer, next } = partOfBoard(look, 'full', 0)
    return next === null ? answer : partOfBoard(look, 'short', from).answer
  },
})

export const readNode = defineReading({
  name: 'read_node',
  description: 'Reads everything about one Node: its own text, the texts passed down to it, which come before that, its settings, what its Ports get, its Links, all its Results, and what keeps it from generating. A Result with "practice" is a placeholder that was made without Higgsfield and took no Credits.',
  input: z.strictObject({
    id: z.string().describe('The id of the Node.'),
    textFrom: goOnFrom.optional().describe('For a text that did not fit: where to go on, as the answer before said. Gives only text.'),
    resultsFrom: goOnFrom.optional().describe('For Results that did not fit: where to go on, as the answer before said.'),
  }),
  async read({ id, textFrom, resultsFrom = 0 }, core) {
    const look = await lookAt(core, ({ rows }) => {
      const node = rows.nodes.find((each) => each.id === id)
      if (!node) throw new Refusal('This Node no longer exists.')
      return node.projectId
    })
    const { board, project } = look
    const node = board.nodes.find((each) => each.id === id)!
    const { part, next } = partOf(node.text, textFrom ?? 0, textFrom === undefined ? 8000 : MOST_BYTES - 1000)
    const text = {
      ...(part && { text: part }),
      ...(next !== null && { moreText: `The text has ${node.text.length} characters. Ask again with textFrom ${next}.` }),
    }
    if (textFrom !== undefined) return { ...named(node), ...text }

    const { model, results, problems, state } = basics(look, node)
    const values: Record<string, unknown> | null = model && { ...runParams(board, node, model), mode: plannedMode(board, node, model) }
    const answer = {
      project, ...headOf(look, node, model), ...text,
      ...listed('passedDown', passedDown(board, node), 3000, (each) => ({ from: named(each.from), text: shorten(each.text, 600) })),
      ...(model && settingsIn('settings', Object.fromEntries(settingParams(model).map(({ name }) => [name, values![name]])), 2000)),
      ...settingsIn('changedSettings', node.settings, 1000),
      ...(model && listed('assetsInPorts', Object.entries(linkedAssets(board, node, model)).flatMap(([port, assets]) => assets.map((asset) => ({ port, ...named(asset) }))), 2000, (each) => each)),
      ...putInPorts(look, node, 1500),
      ...listed('linksIn', board.links.filter((link) => link.to === id), 3000, (link) => ({ id: link.id, from: nodeIn(look, link.from), port: link.port })),
      ...listed('linksOut', board.links.filter((link) => link.from === id), 2000, (link) => ({ id: link.id, to: nodeIn(look, link.to), port: link.port })),
      ...state,
      ...sentences(problems, 1500),
    }
    const { shown, next: nextResult } = new Room(MOST_BYTES - bytesOf(answer) - 500).fill(results, (result) => ({
      ...lookOf(look, result), madeAt: new Date(result.createdAt).toISOString(),
      ...(result.origin === 'generated'
        ? { model: nameOf({ name: result.modelName ?? '' }), ...(result.practice ? { practice: true } : { credits: result.credits }) } : {}),
      ...sourceOf(look, result),
    }), resultsFrom)
    return {
      ...answer,
      ...(shown.length && { results: shown }),
      ...(nextResult !== null && { moreResults: `${results.length - nextResult} older Results are missing here. Ask again with resultsFrom ${nextResult}.` }),
    }
  },
})
