import type { AskedAction } from '../../../core/actions'
import type { Rows } from '../../../shared/changes'
import type { Result } from '../../../shared/types'
import { tell } from '../core'
import { currentProject } from '../copy'
import { act, actTogether, newId } from './act'
import { showNode } from './nodes'

type Place = { x: number; y: number }
const ACTION = { new: 'restore_result', kept: 'keep_result', trashed: 'trash_result' } as const

/** Keeps a Result, moves it to the Trash, or with `new` makes it undecided again. */
export const setStatus = (id: string, status: Result['status']): Promise<boolean> => act(ACTION[status], { id })

/** Puts a copy of a Result on the Board, as an Asset in a Node of its own. */
export async function assetToBoard({ id }: Rows['results'], { x, y }: Place): Promise<void> {
  const nodeId = newId()
  if (await act('put_result_on_board', { id, nodeId, x, y })) showNode(nodeId)
}

/** Shrinks a picture until pictures are files (#82), because the database holds them. `null` if it cannot be opened. */
async function shrink(file: File): Promise<string | null> {
  const bitmap = await createImageBitmap(file).catch(() => null)
  if (!bitmap) return null
  const scale = Math.min(1, 640 / Math.max(bitmap.width, bitmap.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(bitmap.width * scale))
  canvas.height = Math.max(1, Math.round(bitmap.height * scale))
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  return canvas.toDataURL('image/webp', 0.8)
}

async function pictureAction(nodeId: string, file: File, port: string | undefined, at?: string): Promise<AskedAction | null> {
  const src = await shrink(file)
  if (src) return { action: 'add_picture', input: { nodeId, name: file.name, src, port } }
  tell([`"${file.name}" is not a picture this app can open.`], at)
  return null
}

/** Adds the user's own picture as an Asset of a Node, or of the Project when it is meant for a Port. */
export async function addPicture(nodeId: string, file: File, port?: string): Promise<void> {
  const asked = await pictureAction(nodeId, file, port, nodeId)
  if (asked) await actTogether([asked], nodeId)
}

/** Adds an Image Node with the user's own picture. */
export async function pictureToBoard(file: File, { x, y }: Place): Promise<void> {
  const projectId = currentProject().id
  const id = newId()
  const asked = await pictureAction(id, file, undefined)
  if (asked && (await actTogether([{ action: 'add_node', input: { id, projectId, kind: 'image', x, y } }, asked]))) showNode(id)
}
