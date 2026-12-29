import type { Kind, ModelGroup, Setting } from '../../../shared/types'
import { currentProject } from '../copy'
import { useView } from '../view'
import { act, newId } from './act'

export type Place = { x: number; y: number }

/**
 * Selects a Node as soon as it is on the Board, and brings it into view. Asked for before it is there: until the new Node
 * is selected, a key such as Backspace would still mean the one selected before.
 */
export async function showNew(id: string, adding: Promise<boolean>, edit = false): Promise<boolean> {
  useView.setState({ added: { id, edit } })
  const done = await adding
  if (!done && useView.getState().added?.id === id) useView.setState({ added: null })
  return done
}

/** Adds a Node and lets the user type in it. */
export async function addNode(kind: Kind, { x, y }: Place): Promise<void> {
  const id = newId()
  await showNew(id, act('add_node', { id, projectId: currentProject().id, kind, x, y }), true)
}

/** Copies a Node with what it is linked to, but not its Results. */
export async function duplicateNode(id: string): Promise<void> {
  const copy = newId()
  await showNew(copy, act('duplicate_node', { id, newId: copy }, id))
}

export const removeNodes = (ids: string[]): Promise<boolean> => act('delete_nodes', { ids })

export const chooseModel = (id: string, modelId: string, group?: ModelGroup): Promise<boolean> =>
  act('choose_model', { id, modelId, ...(group && { groupId: group.id }) }, id)

/** `null` goes back to the Model's default. */
export const changeSetting = (id: string, name: string, value: Setting | null): Promise<boolean> =>
  act('change_setting', { id, name, value }, id)

/** `null` takes the voice away. */
export const chooseVoice = (id: string, voiceId: string | null): Promise<boolean> => act('choose_voice', { id, voiceId }, id)

export const changeVariants = (id: string, variants: number): Promise<boolean> => act('change_variants', { id, variants }, id)
