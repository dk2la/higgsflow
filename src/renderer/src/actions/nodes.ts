import type { Kind, ModelGroup, Setting } from '../../../shared/types'
import { currentProject, findProject } from '../copy'
import { useView } from '../view'
import { act, newId } from './act'

type Place = { x: number; y: number }

/** Selects a Node that was just added and brings it into view. */
export function showNode(id: string, edit = false): void {
  // The user may have opened another Project meanwhile.
  if (findProject()?.nodes.some((node) => node.id === id)) useView.setState({ added: { id, edit } })
}

/** Adds a Node and lets the user type in it. */
export async function addNode(kind: Kind, { x, y }: Place): Promise<void> {
  const id = newId()
  if (await act('add_node', { id, projectId: currentProject().id, kind, x, y })) showNode(id, true)
}

/** Copies a Node with what it is linked to, but not its Results. */
export async function duplicateNode(id: string): Promise<void> {
  const copy = newId()
  if (await act('duplicate_node', { id, newId: copy }, id)) showNode(copy)
}

export const removeNodes = (ids: string[]): Promise<boolean> => act('delete_nodes', { ids })

export const chooseModel = (id: string, modelId: string, group?: ModelGroup): Promise<boolean> =>
  act('choose_model', { id, modelId, ...(group && { groupId: group.id }) }, id)

/** `null` goes back to the Model's default. */
export const changeSetting = (id: string, name: string, value: Setting | null): Promise<boolean> =>
  act('change_setting', { id, name, value }, id)

export const changeVariants = (id: string, variants: number): Promise<boolean> => act('change_variants', { id, variants }, id)
