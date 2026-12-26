import { useView } from './view'

/**
 * Hands the core what the prototype kept in the storage of the window, which only the window can read. The core takes it once.
 * The storage stays as it is. Files opened by the app share one storage, wherever the app is, so this version finds it.
 */
export async function importPrototype(): Promise<void> {
  const stored = localStorage.getItem('higgsflow-prototype')
  if (stored === null) return
  const failure = await window.higgsflow.importPrototype(stored).catch((error: unknown) => String(error))
  if (failure) useView.setState({ notice: failure })
}
