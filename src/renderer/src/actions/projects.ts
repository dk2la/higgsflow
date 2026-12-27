import { useView } from '../view'
import { act, newId } from './act'

export async function addProject(): Promise<void> {
  const id = newId()
  if (await act('create_project', { id })) openProject(id)
}

/** Only looking, so not an Action. */
export function openProject(projectId: string): void {
  useView.setState({ projectId, viewing: null, added: null, changed: null })
  window.higgsflow.useProject(projectId)
}
