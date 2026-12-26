import { stepsOf, type Step, type Steps } from '../../../shared/changes'
import { answered } from '../core'
import { findProject, useCopy } from '../copy'
import { saveNow } from '../unsaved'
import { useView } from '../view'

/**
 * What undo and redo would do now: in the open Project, and while their panel is open also in the Model groups. Of the
 * two, that is whichever was changed, or undone, last.
 */
export function nextSteps(): { undo: Step & Whose | null; redo: Step & Whose | null } {
  const { steps } = useCopy.getState()
  const project = findProject()
  const visible: Steps[] = []
  if (project) visible.push(stepsOf(steps, project.id))
  if (useView.getState().panel === 'models') visible.push(stepsOf(steps, null))
  const undo = visible.flatMap((each) => (each.undo ? [{ ...each.undo, projectId: each.projectId }] : []))
  const redo = visible.flatMap((each) => (each.redo ? [{ ...each.redo, projectId: each.projectId }] : []))
  return {
    undo: undo.toSorted((a, b) => b.id - a.id)[0] ?? null,
    redo: redo.toSorted((a, b) => b.undoneAt - a.undoneAt)[0] ?? null,
  }
}
interface Whose {
  projectId: string | null
}

let last: Promise<unknown> = Promise.resolve()

/** Undoes or redoes one step, after what was asked for before, and shows the Nodes that changed. */
export function takeStep(which: 'undo' | 'redo'): Promise<void> {
  const taken = last.then(async () => {
    await saveNow()
    const step = nextSteps()[which]
    if (!step) return
    const { projectId, id } = step
    const outcome = await answered(which === 'undo' ? window.higgsflow.undo(projectId, id) : window.higgsflow.redo(projectId))
    if (!outcome.ok || projectId === null || findProject()?.id !== projectId) return
    const { nodeIds } = outcome.result as { nodeIds: string[] }
    if (nodeIds.length) useView.setState({ changed: nodeIds })
  })
  last = taken.catch(() => {})
  return taken
}
