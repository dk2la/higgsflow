import { jobsGoingOn } from '../../../shared/runs'
import { currentProject } from '../copy'
import { agreedCredits, lookAgain } from '../prices'
import { act } from './act'

/** Nodes for which Generate was pressed and the core has not answered. */
const asking = new Set<string>()

/** What the button showed that was pressed: `count` Results for this many `credits`. Without it, that is the one for all variants. */
type Fewer = { count: number; credits: number }

/** Pressing it again meanwhile does nothing. */
export async function generate(id: string, fewer?: Fewer): Promise<void> {
  const { runs, jobs } = currentProject()
  if (asking.has(id) || jobsGoingOn(runs, jobs, id)) return
  asking.add(id)
  if (!(await act('generate', { id, credits: agreedCredits(id), ...fewer }, id))) lookAgain(id)
  asking.delete(id)
}
