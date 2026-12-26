import type { ModelGroup } from '../../../shared/types'
import { useCopy } from '../copy'
import { act } from './act'

type GroupChange = Partial<Omit<ModelGroup, 'id'>>

let last: Promise<unknown> = Promise.resolve()

/**
 * Changes a Model group from how it is when its turn comes: by then the window's copy has the change before it. Does
 * nothing if the group is already like that, or gone.
 */
export function changeGroup(id: string, change: (group: ModelGroup) => GroupChange): void {
  last = last.then(async () => {
    const group = useCopy.getState().rows?.modelGroups.find((each) => each.id === id)
    if (!group) return
    const wanted = change(group)
    const different = (Object.keys(wanted) as (keyof GroupChange)[]).some((field) => JSON.stringify(wanted[field]) !== JSON.stringify(group[field]))
    if (different) await act('change_model_group', { id, ...wanted })
  })
}

export const createGroup = (): Promise<boolean> => act('create_model_group', { name: 'New group' })
export const deleteGroup = (id: string): Promise<boolean> => act('delete_model_group', { id })
