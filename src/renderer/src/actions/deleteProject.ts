import { findProject, useCopy } from '../copy'
import { useView } from '../view'
import { act } from './act'
import { showReady, whileShowing } from './projectFiles'
import { openProject } from './projects'

/** Asks the user, who confirms in a dialog. */
export const askToDelete = (projectId: string): void => useView.setState({ dialog: { type: 'delete', projectId } })

/** Deletes a Project after the user confirmed. Until it is gone, it is shown without its Board. */
export async function deleteProject(id: string): Promise<void> {
  const { deleting } = useView.getState()
  const project = useCopy.getState().rows?.projects.find((each) => each.id === id)
  if (!project || deleting.includes(id)) return
  const name = project.name || 'Untitled project'
  // Sends what was typed first, while the fields are still there.
  const deleted = act('delete_project', { id })
  useView.setState({ deleting: [...deleting, id], viewing: null, added: null, changed: null })
  const done = await whileShowing(`Deleting ${name}…`, deleted)
  useView.setState((view) => ({ deleting: view.deleting.filter((each) => each !== id) }))
  if (!done) return
  showReady(`“${name}” is in the Trash of your Mac.`)
  // Another one is shown now. It is the one to open at the next start too.
  const open = findProject()
  if (open && open.id !== useView.getState().projectId) openProject(open.id)
}
