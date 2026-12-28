import { changedProject, stepsOf, type Outcome, type Part, type PartAnswer, type PartOutcome, type Step, type Steps } from '../../../shared/changes'
import { answered, answerTo, takeOver, tell } from '../core'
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
    showChanged(await answered(which === 'undo' ? window.higgsflow.undo(projectId, id) : window.higgsflow.redo(projectId)))
  })
  last = taken.catch(() => {})
  return taken
}

/** Selects the Nodes that undo or redo changed, if the user is in their Project. */
function showChanged(outcome: Outcome): void {
  if (!outcome.ok || findProject()?.id !== changedProject(outcome.change)) return
  const { nodeIds } = outcome.result as { nodeIds: string[] }
  if (nodeIds.length) useView.setState({ changed: nodeIds })
}

/** What undoing a part would do, with everything that was typed until now. */
export async function lookAtPart(part: Part): Promise<PartAnswer> {
  await saveNow()
  return answerTo(window.higgsflow.partToUndo(part))
}

/** Undoes what the user has `seen` and shows the Nodes that changed. Whoever asked shows why nothing was done. */
export function undoPart(part: Part, seen: string): Promise<PartOutcome> {
  const taken = last.then(async () => {
    await saveNow()
    const outcome: PartOutcome = await answerTo(window.higgsflow.undoPart(part, seen))
    if (outcome.ok) {
      takeOver(outcome.change)
      tell(null)
      showChanged(outcome)
    }
    return outcome
  })
  last = taken.catch(() => {})
  return taken
}
