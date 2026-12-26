import { lstat } from 'node:fs/promises'
import { basename } from 'node:path'
import { z } from 'zod'
import type { Rows } from '../../shared/changes'
import { isLinkedParam } from '../../shared/ports'
import { missingResults } from '../../shared/runs'
import { projectName } from '../deleting'
import { needRoom } from '../diskSpace'
import { exportProject, openProjectFile, PROJECT_FILE_EXTENSION, type ProjectData } from '../projectFile'
import { Refusal } from '../refusal'
import { defineAction } from './action'
import { existing, idFor, newId } from './board'

const path = z.string().startsWith('/', 'Give the full path of the file, starting with "/".')

export const exportProjectAction = defineAction({
  name: 'export_project',
  description: 'Saves a Project with its Board, Results, Trash and media as one file, which can be imported on any Mac. Changes nothing in the Project. Cannot be sent together with other Actions.',
  input: z.strictObject({
    id: z.string().describe('The id of the Project.'),
    path: path.endsWith(PROJECT_FILE_EXTENSION, `The name of the file has to end with "${PROJECT_FILE_EXTENSION}".`)
      .describe(`The full path of the file to write, ending with "${PROJECT_FILE_EXTENSION}". Its folder has to exist.`),
    replace: z.boolean().default(false).describe('Whether a file that is already there may be replaced.'),
  }),
  undoable: false,
  alone: true,
  async stage(input, staging) {
    if (!input.replace && (await lstat(input.path).catch(() => null))) {
      throw new Refusal(`"${basename(input.path)}" already exists. Choose another name.`)
    }
    await exportProject(input.id, input.path, staging)
    return { staged: [] }
  },
  run: async ({ input, rows }) => ({ summary: `export ${projectName((await existing(rows, 'projects', input.id)).name)}` }),
})

export const importProject = defineAction({
  name: 'import_project',
  description: 'Adds the Project from a file made with export_project, always as a new Project. Returns its id. Cannot be sent together with other Actions.',
  input: z.strictObject({ id: newId, path: path.describe('The full path of the file on this Mac. It is not needed afterwards.') }),
  undoable: false,
  alone: true,
  async stage(input, { files, freeSpaceAt, signal }) {
    const file = await openProjectFile(input.path)
    try {
      if (!file.media.length) return { staged: [], found: file.data }
      needRoom(await freeSpaceAt(await files.makeRoot()), file.media.reduce((sum, { size }) => sum + size, 0))
      return { staged: [await files.stageFolder(file.media, signal)], found: file.data }
    } finally {
      file.close()
    }
  },
  async run({ input, rows, models, staged, found, placeFolder }) {
    const projectId = await idFor(rows, 'projects', input.id)
    const { name, nodes, links, attachedAssets, runs, results } = withNewIds(found)
    await rows.insert('projects', { id: projectId, name, position: await rows.nextPosition() })
    const added = async () => ({ projectId, position: await rows.nextPosition() })
    for (const node of nodes) await rows.insert('nodes', { ...node, ...(await added()) })
    for (const link of links) await rows.insert('links', { ...link, ...(await added()) })
    for (const run of runs) await rows.insert('runs', { ...run, ...(await added()) })
    for (const result of results) await rows.insert('results', { ...result, ...(await added()) })
    for (const attached of attachedAssets) await rows.insert('attachedAssets', { ...attached, ...(await added()) })
    // The Board works only once the Models are known here too.
    for (const id of new Set(nodes.flatMap(({ modelId }) => modelId ?? []))) {
      if (!(await rows.get('models', id))?.params) models.wanted.add(id)
    }
    // Last, when nothing can be refused any more.
    for (const folder of staged) await placeFolder(folder, projectId)
    return { summary: `import ${projectName(name)}`, result: { id: projectId } }
  },
})

/** Texts can look like an id, so nothing is replaced in them. */
const holdsResults = (param: string) => isLinkedParam(param) && param !== 'prompt' && param !== 'dialogue'

/** The Project with an id of its own for everything, so that it can be imported beside the one it was made from. */
function withNewIds({ nodes, links, attachedAssets, runs, results, ...project }: ProjectData): ProjectData {
  const chosen = new Map<string, string>()
  const idOf = (kind: 'node' | 'run' | 'result', id: string): string => {
    const key = `${kind} ${id}`
    if (!chosen.has(key)) chosen.set(key, crypto.randomUUID())
    return chosen.get(key)!
  }
  // Also Nodes that were deleted. What one Node made stays together. An empty id stands for no Node.
  const nodeOf = (id: string) => id && idOf('node', id)
  const known = new Set(results.map(({ id }) => id))
  const resultsIn = (value: unknown): unknown =>
    Array.isArray(value) ? value.map(resultsIn) : typeof value === 'string' && known.has(value) ? idOf('result', value) : value
  const sent = (settings: Record<string, unknown>) =>
    Object.fromEntries(Object.entries(settings).map(([name, value]) => [name, holdsResults(name) ? resultsIn(value) : value]))
  // It is compared as text to tell whether a Node is Outdated, so the order has to stay.
  const inputs = (madeFrom: string) => {
    const [modelId, settings] = JSON.parse(madeFrom) as [string, Record<string, unknown>]
    return JSON.stringify([modelId, sent(settings)])
  }
  const newRuns = runs.map((run) => ({
    ...run, id: idOf('run', run.id), nodeId: nodeOf(run.nodeId), settings: sent(run.settings), madeFrom: inputs(run.madeFrom),
  }))
  const newResults = results.map((result) => ({
    ...result, id: idOf('result', result.id), nodeId: nodeOf(result.nodeId), runId: result.runId === null ? null : idOf('run', result.runId),
    settings: result.settings && sent(result.settings), madeFrom: result.madeFrom === null ? null : inputs(result.madeFrom),
  }))
  return {
    ...project,
    nodes: nodes.map((node) => ({ ...node, id: nodeOf(node.id) })),
    links: links.map((link) => ({ ...link, id: crypto.randomUUID(), from: nodeOf(link.from), to: nodeOf(link.to) })),
    attachedAssets: attachedAssets.map((attached) => ({
      ...attached, id: crypto.randomUUID(), nodeId: nodeOf(attached.nodeId), resultId: idOf('result', attached.resultId),
    })),
    // Nobody goes on with a Run that was exported while it was running.
    runs: newRuns.map((run) => (run.state === 'running' ? { ...run, state: endOf(run, newResults) } : run)),
    results: newResults,
  }
}

const endOf = (run: Pick<Rows['runs'], 'id' | 'count'>, results: Pick<Rows['results'], 'runId'>[]) =>
  missingResults(run, results) ? 'interrupted' : 'done'
