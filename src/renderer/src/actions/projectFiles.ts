import { currentProject } from '../copy'
import { useView } from '../view'
import { act, newId } from './act'
import { openProject } from './projects'

/** Shows what is being done as long as it takes. The user can go on meanwhile. */
export async function whileShowing(what: string, work: Promise<boolean>): Promise<boolean> {
  useView.setState(({ working }) => ({ working: [...working, what] }))
  try {
    return await work
  } finally {
    useView.setState(({ working }) => ({ working: working.toSpliced(working.indexOf(what), 1) }))
  }
}

/** Asks where to, and saves the open Project there as one file. */
export async function exportProject(): Promise<void> {
  const { id, name } = currentProject()
  const path = await window.higgsflow.chooseFile({ exportOf: name })
  if (!path) return
  // The dialog has asked whether to replace a file that was there.
  if (!(await whileShowing(`Exporting ${name || 'project'}…`, act('export_project', { id, path, replace: true })))) return
  showReady(`Exported as “${path.slice(path.lastIndexOf('/') + 1)}”.`)
}

/** Shows for a moment what became of something that took long. */
export function showReady(ready: string): void {
  useView.setState({ ready })
  setTimeout(() => { if (useView.getState().ready === ready) useView.setState({ ready: null }) }, 6000)
}

/** Asks for a file, adds the Project in it and opens it. */
export async function importProject(): Promise<void> {
  const path = await window.higgsflow.chooseFile({})
  if (!path) return
  const id = newId()
  if (await whileShowing('Importing a project…', act('import_project', { id, path }))) openProject(id)
}
