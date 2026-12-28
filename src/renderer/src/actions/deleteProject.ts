import { projectName } from '../../../shared/names'
import { findProject, useCopy } from '../copy'
import { showReady, whileShowing } from '../core'
import { useView } from '../view'
import { act } from './act'
import { openProject } from './projects'

/** Asks the user, who confirms in a dialog. */
export const askToDelete = (projectId: string): void => useView.setState({ dialog: { type: 'delete', projectId } })

/** Deletes a Project after the user confirmed. */
export const deleteProject = (id: string): Promise<void> => whileDeleting(id, () => act('delete_project', { id }))

/** Until the Project is gone, it is shown without its Board. `remove` sends what was typed first, while the fields are still there. */
export async function whileDeleting(id: string, remove: () => Promise<boolean>): Promise<void> {
  const { deleting } = useView.getState()
  const project = useCopy.getState().rows?.projects.find((each) => each.id === id)
  if (!project || deleting.includes(id)) return
  const name = projectName(project.name)
  const deleted = remove()
  useView.setState({ deleting: [...deleting, id], ...(findProject()?.id === id && { viewing: null, added: null, changed: null }) })
  const done = await whileShowing(`Deleting ${name}…`, deleted)
  useView.setState((view) => ({ deleting: view.deleting.filter((each) => each !== id) }))
  if (!done) return
  showReady(`“${name}” is in the Trash of your Mac.`)
  // Another one is shown now. It is the one to open at the next start too.
  const open = findProject()
  if (open && open.id !== useView.getState().projectId) openProject(open.id)
}
