import { showReady } from './actions/projectFiles'
import { tell } from './core'
import { checkFiles } from './files'
import { findProgram, usePrograms } from './programs'
import { useView } from './view'

/** Results that were opened a moment ago. Blender takes some seconds to appear, and a second press would start another one. */
const starting = new Set<string>()

const OPENING = 'Opening in Blender…'

/** Opens a 3D Result in Blender. Without Blender it says so, and lets the user show where it is. */
export async function openInBlender(resultId: string): Promise<void> {
  if (starting.has(resultId)) return
  starting.add(resultId)
  setTimeout(() => starting.delete(resultId), 5000)
  await findProgram('blender')
  if (!usePrograms.getState().blender?.path) {
    starting.delete(resultId)
    return useView.setState({ dialog: { type: 'blender', resultId } })
  }
  showReady(OPENING)
  const reason = await window.higgsflow.openInBlender(resultId).catch(() => 'This could not be opened in Blender.')
  starting.delete(resultId)
  if (!reason) return
  if (useView.getState().ready === OPENING) useView.setState({ ready: null })
  tell([reason])
  void checkFiles()
}
