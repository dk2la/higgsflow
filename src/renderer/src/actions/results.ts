import type { Rows } from '../../../shared/changes'
import type { Result } from '../../../shared/types'
import { currentProject } from '../copy'
import { isWhole, kindOf } from '../ownFiles'
import { act, actTogether, newId } from './act'
import { showNew } from './nodes'

type Place = { x: number; y: number }
const ACTION = { new: 'restore_result', kept: 'keep_result', trashed: 'trash_result' } as const

/** Keeps a Result, moves it to the Trash, or with `new` makes it undecided again. */
export const setStatus = (id: string, status: Result['status']): Promise<boolean> => act(ACTION[status], { id })

/** Puts a copy of a Result on the Board, as an Asset in a Node of its own. */
export async function assetToBoard({ id }: Rows['results'], { x, y }: Place): Promise<void> {
  const nodeId = newId()
  await showNew(nodeId, act('put_result_on_board', { id, nodeId, x, y }))
}

/** Adds a file of the user's own as an Asset of a Node, or of the Project when it is meant for a Port. */
export async function addFile(nodeId: string, file: File, port?: string): Promise<void> {
  if (!await isWhole(file, nodeId)) return
  await act('add_file', { nodeId, path: window.higgsflow.pathOf(file), port }, nodeId)
}

/** Adds a Node with a file of the user's own. */
export async function fileToBoard(file: File, { x, y }: Place): Promise<void> {
  const projectId = currentProject().id
  if (!await isWhole(file)) return
  const id = newId()
  await showNew(id, actTogether([
    { action: 'add_node', input: { id, projectId, kind: kindOf(file), x, y } },
    { action: 'add_file', input: { nodeId: id, path: window.higgsflow.pathOf(file) } },
  ]))
}
