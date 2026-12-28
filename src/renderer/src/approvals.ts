import { create } from 'zustand'
import type { Answered, Approval } from '../../shared/approvals'
import { whileDeleting } from './actions/deleteProject'
import { useCopy } from './copy'
import { tell } from './core'
import { lookAgain } from './prices'
import { saveNow } from './unsaved'
import { useView } from './view'
import { leadToNodes } from './watching'

/** How long nothing can be answered after another Approval came to where the user may be pressing just now. */
const SETTLES_MS = 600

interface Approvals {
  /** What waits for the user or is being done now, in the order it was asked. */
  approvals: Approval[]
  settling: boolean
  /** Those the user has just answered, from the press on, so that a double click is one answer. */
  answering: string[]
  /** What the user is writing about why not, by Approval. One that is shown in two places is the same in both. */
  whys: Record<string, string>
}
export const useApprovals = create<Approvals>(() => ({ approvals: [], settling: false, answering: [], whys: {} }))

/** Forgets the Approval whose notification was clicked. */
let stopWaiting = () => {}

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
    /** A window that was only opened for this has neither the Approval nor its Project yet. */
    const lead = () => {
      const approval = useApprovals.getState().approvals.find((each) => each.id === id)
      if (!approval || !useCopy.getState().rows) return
      stopWaiting()
      leadTo(approval)
    }
    stopWaiting()
    const waiting = [useApprovals.subscribe(lead), useCopy.subscribe(lead)]
    stopWaiting = () => { for (const stop of waiting) stop() }
    lead()
  })
}

const answered = (asking: Promise<Answered>): Promise<Answered> =>
  asking.catch((error: unknown) => ({ ok: false, reason: error instanceof Error ? error.message : String(error) }))

export const writeWhy = ({ id }: Approval, why: string): void => useApprovals.setState(({ whys }) => ({ whys: { ...whys, [id]: why } }))

/** Whether pressing does nothing now. */
export const isOff = ({ settling, answering }: Approvals, { id, state }: Approval): boolean => settling || answering.includes(id) || state !== 'waiting'

/** Answers it, once. */
function answer(approval: Approval, work: () => Promise<void>): void {
  if (isOff(useApprovals.getState(), approval)) return
  useApprovals.setState(({ answering }) => ({ answering: [...answering, approval.id] }))
  void work().finally(() => useApprovals.setState(({ answering }) => ({ answering: answering.filter((id) => id !== approval.id) })))
}
export const approve = (approval: Approval): void => answer(approval, () => doApprove(approval))
export const decline = (approval: Approval): void => answer(approval, () => doDecline(approval))

async function doApprove({ id, about, project, runs }: Approval): Promise<void> {
  const doIt = async () => {
    // What the user typed a moment ago counts too. If it would be overwritten, they are asked anew.
    await saveNow()
    const answer = await answered(window.higgsflow.approve(id))
    // Asked anew, the Approval itself says why.
    tell(answer.ok || answer.approval ? null : [answer.reason])
    if (!answer.ok && answer.problem) useView.setState({ dialog: { type: 'higgsfield' } })
    if (!answer.ok && about === 'credits') lookAgain(...runs.map(({ nodeId }) => nodeId))
    return answer.ok
  }
  const isThere = useCopy.getState().rows?.projects.some((each) => each.id === project.id)
  if (about === 'deletion' && isThere) await whileDeleting(project.id, doIt)
  else await doIt()
}

async function doDecline({ id }: Approval): Promise<void> {
  const answer = await answered(window.higgsflow.decline(id, useApprovals.getState().whys[id] ?? ''))
  tell(answer.ok ? null : [answer.reason])
}

/** Shows the Nodes an Agent asks about, or only one of them, in their Project. Those it would make first are not there yet. */
export const leadTo = ({ project, runs }: Approval, only?: string): void =>
  leadToNodes(project.id, runs.map(({ nodeId }) => nodeId).filter((id) => !only || id === only))
