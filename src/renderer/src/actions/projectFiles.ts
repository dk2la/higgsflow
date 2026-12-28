import { currentProject, useCopy } from '../copy'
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
  if (path) await importFrom(path)
}

/** Adds the Project in the file and opens it. Shows why if that did not work, and says whether it did. */
async function importFrom(path: string): Promise<boolean> {
  const id = newId()
  const isAdded = await whileShowing('Importing a project…', act('import_project', { id, path }))
  if (isAdded) openProject(id)
  return isAdded
}

/** Imports the files the user opens in Finder, also those the app was started with, from when the Projects are there. */
export function followOpenedFiles(): void {
  window.higgsflow.onOpenedFiles(() => void importOpened())
  const stop = useCopy.subscribe(({ rows }) => {
    if (!rows) return
    stop()
    void importOpened()
  })
}

let importing = false

/** One after the other. A file that is opened meanwhile is taken too, and why some were refused is shown at the end. */
async function importOpened(): Promise<void> {
  // Before the Projects are there, the window would go back to the last one after opening the new one.
  if (importing || !useCopy.getState().rows) return
  importing = true
  const refused: (string | null)[] = []
  try {
    for (let paths; (paths = await window.higgsflow.takeOpenedFiles()).length;) {
      for (const path of paths) if (!(await importFrom(path))) refused.push(useView.getState().notice)
    }
  } finally {
    importing = false
  }
  if (refused.length) useView.setState({ notice: refused.filter(Boolean).join(' ') })
}
