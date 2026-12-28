import { basename, parse } from 'node:path'
import { z } from 'zod'
import type { Rows } from '../../shared/changes'
import type { MediaKind, Result } from '../../shared/types'
import { Refusal } from '../refusal'
import type { RowStore } from '../rows'
import { defineAction } from './action'
import { existing, idFor, nameOf, newId, nodeId, resultId, x, y } from './board'
import { attach } from './ports'

/** What the user calls a file of each kind, and the Node that can hold it. */
const FILES: Record<MediaKind, [file: string, node: string]> = {
  image: ['a picture', 'an Image Node'], video: ['a video', 'a Video Node'], audio: ['a sound', 'an Audio Node'], '3d': ['a 3D model', 'a 3D Node'],
}

/** Called `add_picture` until it took other files too, which older entries of the Activity still say. */
export const addFile = defineAction({
  name: 'add_file',
  description: 'Adds a picture, video, sound or 3D model of the user\'s own as an Asset: of a Node of its kind, or straight into a Port of any Node. Returns the id of the Result.',
  input: z.strictObject({
    id: newId, nodeId,
    port: z.string().optional().describe('The Port to put it into, such as "start_image". Left out, it becomes an Asset of the Node itself.'),
    path: z.string().startsWith('/', 'Give the full path of the file, starting with "/".')
      .describe('The full path of the file on this Mac. It is copied unchanged, so the original is not needed afterwards. The files a 3D model names are copied too, if they are beside it.'),
  }),
  usesFiles: true,
  async stage(input, { files, signal }) {
    const { staged, kind } = await files.stageFile(input.path, signal)
    return { staged: [staged], found: kind }
  },
  async run({ input, rows, models, staged, found: kind, place, newId, now }) {
    const node = await existing(rows, 'nodes', input.nodeId)
    if (input.port === undefined && node.kind !== kind) {
      const [file, holder] = FILES[kind]
      throw new Refusal(`"${nameOf(node)}" cannot hold ${file}. Add it to ${holder} or put it into a Port.`)
    }
    const result: Rows['results'] = {
      id: await idFor(rows, 'results', input.id ?? newId()), projectId: node.projectId, nodeId: input.port === undefined ? node.id : '',
      runId: null, jobId: null, practice: false, kind, status: 'kept', origin: 'file', name: basename(input.path), file: null, parts: [],
      seed: 0, prompt: '', modelId: null, modelName: null, settings: null, credits: 0, madeFrom: null, cameFrom: null, createdAt: now,
      position: await rows.nextPosition(),
    }
    await rows.insert('results', result)
    if (input.port !== undefined) await attach(rows, models, result, node.id, input.port)
    // Last, when nothing can be refused any more. One in a Port belongs to no Node, so it keeps its own name.
    const named = { kind: result.kind, name: input.port === undefined ? node.name : parse(input.path).name }
    await rows.update('results', result.id, await place(staged[0]!, node.projectId, named))
    return { summary: `add ${result.name} to ${nameOf(node)}`, result: { id: result.id } }
  },
})

async function setStatus(rows: RowStore, id: string, status: Result['status']): Promise<Rows['results']> {
  const result = await existing(rows, 'results', id)
  await rows.update('results', id, { status })
  return result
}

export const keepResult = defineAction({
  name: 'keep_result',
  description: 'Keeps a Result, which makes it an Asset. Only Assets reach other Nodes.',
  input: z.strictObject({ id: resultId }),
  run: async ({ input, rows }) => ({ summary: `keep ${(await setStatus(rows, input.id, 'kept')).name}` }),
})

export const trashResult = defineAction({
  name: 'trash_result',
  description: 'Moves a Result to the Trash. It can be restored.',
  input: z.strictObject({ id: resultId }),
  run: async ({ input, rows }) => ({ summary: `trash ${(await setStatus(rows, input.id, 'trashed')).name}` }),
})

export const restoreResult = defineAction({
  name: 'restore_result',
  description: 'Makes a Result undecided again: takes it out of the Trash, or stops keeping it.',
  input: z.strictObject({ id: resultId }),
  async run({ input, rows }) {
    const { status, name } = await setStatus(rows, input.id, 'new')
    return { summary: `${status === 'kept' ? 'stop keeping' : 'restore'} ${name}` }
  },
})

export const putResultOnBoard = defineAction({
  name: 'put_result_on_board',
  description: 'Puts a copy of a Result on the Board, as an Asset in a new Node of its own. Returns the ids of the Node and the copy.',
  input: z.strictObject({ id: resultId, nodeId: newId, x, y }),
  async run({ input: { id, nodeId: chosen, x, y }, rows, models, newId }) {
    const result = await existing(rows, 'results', id)
    const { projectId, kind, name } = result
    const newNode = await idFor(rows, 'nodes', chosen)
    await rows.insert('nodes', {
      id: newNode, projectId, kind, name, text: '', modelId: await models.favourite(kind), settings: {}, voice: null, variants: 1, x, y,
      position: await rows.nextPosition(),
    })
    const copy: Rows['results'] = {
      ...result, id: newId(), nodeId: newNode, runId: null, status: 'kept', origin: 'file', credits: 0,
      position: await rows.nextPosition(),
    }
    await rows.insert('results', copy)
    return { summary: `put ${name} on the Board`, result: { nodeId: newNode, resultId: copy.id } }
  },
})
