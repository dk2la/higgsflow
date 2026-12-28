import { Bot } from 'lucide-react'
import { inResults, questionOf, type Approval } from '../../../shared/approvals'
import { inCreditsOrFree } from '../../../shared/credits'
import { approve, decline, isOff, leadTo, useApprovals, writeWhy } from '../approvals'
import { useCopy, useOpenRow } from '../copy'
import { AboutBudget } from './Budget'
import { BeforeDeleting } from './Dialogs'

/** What Agents ask the user. It never takes the focus, and no shortcut answers it: the user may be typing when it comes. */
export function Approvals() {
  const approvals = useApprovals((state) => state.approvals)
  return (
    <div className="approvals" role="region" aria-label="Approvals" aria-live="polite">
      {approvals.map((approval) => <Asked key={approval.id} approval={approval} />)}
    </div>
  )
}

/** The Nodes it would generate on. A press leads to one, if it is there already. */
function Runs({ approval }: { approval: Approval }) {
  const nodes = useCopy((copy) => copy.rows?.nodes)
  return (
    <ul>
      {approval.runs.map(({ nodeId, name, count, credits }) => (
        <li key={nodeId}>
          <button className="row" disabled={!nodes?.some((node) => node.id === nodeId)} onClick={() => leadTo(approval, nodeId)}>
            <span className="grow">{name}</span>
            <span className="count">{inResults(count)} · {inCreditsOrFree(credits)}</span>
          </button>
        </li>
      ))}
    </ul>
  )
}

/** The question, and what answers it. It may be shown in more than one place. */
export function Asked({ approval }: { approval: Approval }) {
  const { about, project, credits, others, again, state } = approval
  const why = useApprovals(({ whys }) => whys[approval.id] ?? '')
  const isElsewhere = useOpenRow()?.id !== project.id
  const deletes = about === 'deletion'
  // Not `disabled`: then the focus of a user who is already there would be lost.
  const off = useApprovals((view) => isOff(view, approval))
  const doing = deletes ? 'Deleting…' : 'Starting…'
  return (
    <form
      className="approval floating" role="group" aria-label={questionOf(approval)}
      onSubmit={(event) => { event.preventDefault(); decline(approval) }}
      // ⌘↵ would generate on the selected Node.
      onKeyDown={(event) => { if (event.key === 'Enter') event.stopPropagation() }}
    >
      <header><Bot /><span>{questionOf(approval)}</span></header>
      {again && <p className="hint note">{again}</p>}
      {deletes ? <BeforeDeleting id={project.id} /> : <Runs approval={approval} />}
      {!deletes && isElsewhere && <p className="hint">In “{project.name}”</p>}
      {others > 0 && <p className="hint">{others === 1 ? 'One other change is' : `${others} other changes are`} made with it.</p>}
      {!deletes && <AboutBudget projectId={project.id} credits={credits} />}
      <div className="answer">
        <input className="field" aria-label="Why not" placeholder="If not, why?" value={why} onChange={(event) => writeWhy(approval, event.target.value)} />
        <button className="secondary" aria-disabled={off}>Decline</button>
        <button type="button" className={deletes ? 'secondary danger' : 'primary'} aria-disabled={off} onClick={() => approve(approval)}>
          {state === 'waiting' ? (deletes ? 'Delete project' : `Approve · ${inCreditsOrFree(credits)}`) : doing}
        </button>
      </div>
    </form>
  )
}
