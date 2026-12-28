import type { Rows } from '../../../shared/changes'
import { jobsGoingOn } from '../../../shared/runs'
import { currentProject, type OpenProject } from '../copy'
import { agreedCredits, lookAgain } from '../prices'
import { act } from './act'

/** The Jobs whose Results a Node is still waiting for. `null` when it is not generating. */
export const waitingFor = (project: OpenProject, nodeId: string): Rows['jobs'][] | null => jobsGoingOn(project.runs, project.jobs, nodeId)

/** Nodes for which Generate was pressed and the core has not answered. */
const asking = new Set<string>()

/** What the button showed that was pressed: `count` Results for this many `credits`. Without it, that is the one for all variants. */
type Fewer = { count: number; credits: number }

/** Pressing it again meanwhile does nothing. */
export async function generate(id: string, fewer?: Fewer): Promise<void> {
  if (asking.has(id) || waitingFor(currentProject(), id) !== null) return
  asking.add(id)
  if (!(await act('generate', { id, credits: agreedCredits(id), ...fewer }, id))) lookAgain(id)
  asking.delete(id)
}
