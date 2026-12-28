import type { ContentBlock } from '@modelcontextprotocol/server'
import { z } from 'zod'
import { Refusal } from '../core'
import type { Approval, ApprovalState } from '../shared/approvals'
import { listed, named, nameOf, shorten } from './size'
import { defineReading, inJson } from './tool'
import { secondsToWait, waitFor } from './waiting'

/** What the user is asked, with the numbers they see. */
const whatOf = ({ about, project, runs, results, credits }: Approval) => ({
  project: named(project),
  ...(about === 'deletion' ? { deletes: 'the Project' } : {
    ...listed('runs', runs, 8000, (run) => ({
      ...(run.nodeId && { node: { id: run.nodeId, name: nameOf(run) } }), ...(run.action !== 'generate' && { action: run.action }), results: run.count, credits: run.credits,
    })),
    results, credits,
  }),
})

/** The answer to Actions that wait for the user now. */
export const askedUser = (approval: Approval): ContentBlock[] => inJson({
  done: false, approval: { id: approval.id, ...whatOf(approval) },
  next: 'The user was asked for their Approval. Nothing is done before they answer. Call wait_for_approval with its id to learn what they decided.',
})

function describe({ approval, end }: ApprovalState) {
  const { id, again, state } = approval
  if (!end) {
    return {
      id, state,
      ...(again && { askedAnew: again, ...whatOf(approval) }),
      more: state === 'waiting'
        ? 'The user has not answered yet, and nothing was done. Ask again to go on waiting.'
        : 'The user approved it, and it is being done now. Ask again to go on waiting.',
    }
  }
  if (end.state === 'done') {
    return {
      id, state: end.state, results: end.results, ...(end.step && { step: { id: end.step.id, summary: shorten(end.step.summary, 400) } }),
      ...(end.withinBudget && {
        withinBudget: true,
        next: 'Nobody was asked any more, because you did the same within the Budget meanwhile. Only what the results name was done.',
      }),
    }
  }
  if (end.state === 'refused') {
    return { id, state: end.state, reason: shorten(end.reason, 4000), next: 'The user approved it, but it could not be done. Nothing was changed.' }
  }
  return {
    id, state: end.state, ...(end.why && { why: shorten(end.why, 8000) }),
    next: 'Nothing was done. Do not ask for the same again unless the user wants it.',
  }
}

const NOT_KNOWN = 'HiggsFlow knows no such Approval of yours. What was not answered when it was closed is gone, and nothing of it was done. Look at the Board, and ask again if it is still wanted.'

export const waitForApproval = defineReading({
  name: 'wait_for_approval',
  description: 'Waits until the user has answered an Approval you asked for by spending Credits or deleting a Project, and says what became of it: "done" with the result of each Action, "declined" with the reason if the user gave one, or "refused" if they approved but it could not be done any more. When the time is up before, it says so: then ask again. The user may take long. If "askedAnew" is there, they have to approve once more, and it says why: it would take more Credits than they approved, or something else would be generated, or what was changed on the Board meanwhile would be lost, and the id is then another one, or something is wrong with Higgsfield that they can put right.',
  input: z.strictObject({ id: z.string().describe('The id of the Approval.'), seconds: secondsToWait }),
  async read({ id, seconds }, core, { actor, signal }) {
    /** The one that waited when the Agent began to wait. When the user is asked anew, the Agent is told. */
    let first: string | undefined
    return describe(await waitFor({
      async look() {
        const found = core.approval(actor, id)
        if (!found) throw new Refusal(NOT_KNOWN)
        first ??= found.approval.id
        return found
      },
      isOver: ({ approval, end }) => end !== null || approval.id !== first,
      listen: (changed) => core.onApprovals(changed), seconds, signal,
    }))
  },
})
