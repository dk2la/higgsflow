import { waitingResults } from '../../../shared/runs'
import { currentProject, type OpenProject } from '../copy'
import { agreedCredits, lookAgain } from '../prices'
import { act } from './act'

/** How many Results a Node is still waiting for. `null` when it is not generating. */
export const waitingFor = (project: OpenProject, nodeId: string): number | null => waitingResults(project.runs, project.jobs, nodeId)

/** Nodes for which Generate was pressed and the core has not answered. */
const asking = new Set<string>()

/** Pressing it again meanwhile does nothing. */
export async function generate(id: string): Promise<void> {
  if (asking.has(id) || waitingFor(currentProject(), id) !== null) return
  asking.add(id)
  if (!(await act('generate', { id, credits: agreedCredits(id) }, id))) lookAgain(id)
  asking.delete(id)
}
