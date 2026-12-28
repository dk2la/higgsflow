import { lstat } from 'node:fs/promises'
import { basename } from 'node:path'
import { z } from 'zod'
import { projectName } from '../../shared/names'
import { needRoom } from '../diskSpace'
import { exportProject, openFileToImport, PROJECT_FILE_EXTENSION, settled, type ProjectData } from '../projectFile'
import { Refusal } from '../refusal'
import { madeFromWithResultIds, withResultIds } from '../sentValues'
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
  usesFiles: true,
  async stage(input, staging) {
    if (!input.replace && (await lstat(input.path).catch(() => null))) {
      throw new Refusal(`"${basename(input.path)}" already exists. Choose another name.`)
    }
    await exportProject(input.id, input.path, staging)
    return { staged: [], isDone: true }
  },
  run: async ({ input, rows }) => ({ summary: `export ${projectName((await existing(rows, 'projects', input.id)).name)}` }),
})

export const importProject = defineAction({
  name: 'import_project',
  description: 'Adds the Project from a file made with export_project, always as a new Project. Returns its id. Cannot be sent together with other Actions.',
  input: z.strictObject({ id: newId, path: path.describe('The full path of the file on this Mac. It is not needed afterwards.') }),
  undoable: false,
  alone: true,
  usesFiles: true,
  async stage(input, { files, freeSpaceAt, signal }) {
    const file = await openFileToImport(input.path)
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
    const { name, nodes, links, attachedAssets, runs, jobs, results } = withNewIds(settled(found))
    await rows.insert('projects', { id: projectId, name, budget: null, position: await rows.nextPosition() })
    const added = async () => ({ projectId, position: await rows.nextPosition() })
    for (const node of nodes) await rows.insert('nodes', { ...node, ...(await added()) })
    for (const link of links) await rows.insert('links', { ...link, ...(await added()) })
    for (const run of runs) await rows.insert('runs', { ...run, budgetId: null, ...(await added()) })
    for (const job of jobs) await rows.insert('jobs', { ...job, higgsfieldId: null, reason: null, ...(await added()) })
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

/** The Project with an id of its own for everything, so that it can be imported beside the one it was made from. */
function withNewIds({ nodes, links, attachedAssets, runs, jobs, results, ...project }: ProjectData): ProjectData {
  const chosen = new Map<string, string>()
  const idOf = (kind: 'node' | 'run' | 'job' | 'result', id: string): string => {
    const key = `${kind} ${id}`
    if (!chosen.has(key)) chosen.set(key, crypto.randomUUID())
    return chosen.get(key)!
  }
  // Also Nodes that were deleted. What one Node made stays together. An empty id stands for no Node.
  const nodeOf = (id: string) => id && idOf('node', id)
  const known = new Set(results.map(({ id }) => id))
  const resultOf = (id: string) => (known.has(id) ? idOf('result', id) : id)
  const sent = (settings: Record<string, unknown>) => withResultIds(settings, resultOf)
  const inputs = (madeFrom: string) => madeFromWithResultIds(madeFrom, resultOf).madeFrom
  return {
    ...project,
    nodes: nodes.map((node) => ({ ...node, id: nodeOf(node.id) })),
    links: links.map((link) => ({ ...link, id: crypto.randomUUID(), from: nodeOf(link.from), to: nodeOf(link.to) })),
    attachedAssets: attachedAssets.map((attached) => ({
      ...attached, id: crypto.randomUUID(), nodeId: nodeOf(attached.nodeId), resultId: idOf('result', attached.resultId),
    })),
    runs: runs.map((run) => ({
      ...run, id: idOf('run', run.id), nodeId: nodeOf(run.nodeId), settings: sent(run.settings), madeFrom: inputs(run.madeFrom),
      resultId: run.resultId === null ? null : resultOf(run.resultId),
    })),
    jobs: jobs.map((job) => ({ ...job, id: idOf('job', job.id), runId: idOf('run', job.runId) })),
    results: results.map((result) => ({
      ...result, id: idOf('result', result.id), nodeId: nodeOf(result.nodeId), runId: result.runId === null ? null : idOf('run', result.runId),
      jobId: result.jobId === null ? null : idOf('job', result.jobId), settings: result.settings && sent(result.settings),
      madeFrom: result.madeFrom === null ? null : inputs(result.madeFrom),
      // Its video may be gone. The id would then mean nothing in this Project.
      cameFrom: result.cameFrom && known.has(result.cameFrom.resultId)
        ? { ...result.cameFrom, resultId: idOf('result', result.cameFrom.resultId) } : null,
    })),
  }
}
