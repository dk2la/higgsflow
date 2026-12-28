import { create } from 'zustand'
import type { Answered, Approval } from '../../shared/approvals'
import { whileDeleting } from './actions/deleteProject'
import { openProject } from './actions/projects'
import { findProject, useCopy } from './copy'
import { tell } from './core'
import { lookAgain } from './prices'
import { saveNow } from './unsaved'
import { useView } from './view'
import { showNodes } from './watching'

/** How long nothing can be answered after another Approval came to where the user may be pressing just now. */
const SETTLES_MS = 600

interface Approvals {
  /** What waits for the user or is being done now, in the order it was asked. */
  approvals: Approval[]
  settling: boolean
}
export const useApprovals = create<Approvals>(() => ({ approvals: [], settling: false }))

/** Shows what Agents ask, from now on. */
export function followApprovals(): void {
  let settled: ReturnType<typeof setTimeout> | undefined
  const idsOf = (approvals: Approval[]) => approvals.map(({ id }) => id).join()
  window.higgsflow.onApprovals((approvals) => {
    if (idsOf(approvals) === idsOf(useApprovals.getState().approvals)) return useApprovals.setState({ approvals })
    useApprovals.setState({ approvals, settling: true })
    clearTimeout(settled)
    settled = setTimeout(() => useApprovals.setState({ settling: false }), SETTLES_MS)
  })
  window.higgsflow.onShowApproval((id) => {
    const approval = useApprovals.getState().approvals.find((each) => each.id === id)
    if (approval) leadTo(approval)
  })
}

const answered = (asking: Promise<Answered>): Promise<Answered> =>
  asking.catch((error: unknown) => ({ ok: false, reason: error instanceof Error ? error.message : String(error) }))

export async function approve({ id, about, project, runs }: Approval): Promise<void> {
  const doIt = async () => {
    // What the user typed a moment ago goes into it.
    await saveNow()
    const answer = await answered(window.higgsflow.approve(id))
    // Asked anew, the Approval itself says why.
    tell(answer.ok || answer.approval ? null : [answer.reason])
    if (!answer.ok && about === 'credits') lookAgain(...runs.map(({ nodeId }) => nodeId))
    return answer.ok
  }
  const isThere = useCopy.getState().rows?.projects.some((each) => each.id === project.id)
  if (about === 'deletion' && isThere) await whileDeleting(project.id, doIt)
  else await doIt()
}

export async function decline({ id }: Approval, why: string): Promise<void> {
  const answer = await answered(window.higgsflow.decline(id, why))
  tell(answer.ok ? null : [answer.reason])
}

/** Shows the Nodes an Agent asks about, or only one of them, in their Project. Those it would make first are not there yet. */
export function leadTo({ project, runs }: Approval, only?: string): void {
  if (!useCopy.getState().rows?.projects.some((each) => each.id === project.id)) return
  if (findProject()?.id !== project.id) openProject(project.id)
  useView.setState({ viewing: null, dialog: null })
  const there = findProject()!.nodes.map((node) => node.id)
  const ids = runs.map(({ nodeId }) => nodeId).filter((id) => there.includes(id) && (!only || id === only))
  if (ids.length) showNodes(ids)
}
