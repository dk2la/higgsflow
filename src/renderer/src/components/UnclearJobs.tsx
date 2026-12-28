import { X } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import type { ActionInputs } from '../../../core/actions'
import type { Rows } from '../../../shared/changes'
import { foundUrl } from '../../../shared/connection'
import type { FoundJob, FoundJobs } from '../../../shared/foundJobs'
import { askedInTrash, SINCE_BACKUP, unsettled } from '../../../shared/runs'
import { actTogether } from '../actions/act'
import { useCopy, useProject } from '../copy'
import { clock, timeOf } from '../time'
import { useView } from '../view'
import { close, Modal } from './Modal'

/** What is said about Jobs of these Runs of which nobody knows whether Higgsfield took them. It stays until the user has answered. */
export function Unsettled({ runs }: { runs: Rows['runs'][] }) {
  const { jobs } = useProject()
  return unsettled(runs, jobs).map(({ run, jobs: unclear, says }) => (
    <div key={run.id} className="unsettled">
      <div className="note">{says}</div>
      <button className="secondary" onClick={() => useView.setState({ dialog: { type: 'unclear', runId: run.id } })}>
        Look for {unclear.length === 1 ? 'it' : 'them'} on Higgsfield
      </button>
    </div>
  ))
}

/** The same about Runs that nothing on the Board can ask about any more. */
export const UnsettledInTrash = () => askedInTrash(useProject()).map((run) => (
  <section key={run.id} className="group" aria-label={`About ${run.name}`}>
    <p className="hint">“{run.name}” is no longer on the board.</p>
    <Unsettled runs={[run]} />
  </section>
))

/** Shows what Higgsfield has that may be the unclear Jobs of a Run, and asks the user, until it is known of all of them. */
export function UnclearJobs({ runId }: { runId: string }) {
  const { runs, jobs } = useProject()
  const [question] = unsettled(runs.filter(({ id }) => id === runId), jobs)
  const isSettled = question === undefined
  useEffect(() => { if (isSettled) close() }, [isSettled])
  return question ? <Question run={question.run} unclear={question.jobs} /> : null
}

const NOT_READ: FoundJobs = { unknown: 'HiggsFlow could not look at what Higgsfield has.' }

function Question({ run, unclear }: { run: Rows['runs']; unclear: Rows['jobs'][] }) {
  /** `null` while HiggsFlow looks. */
  const [answer, setAnswer] = useState<FoundJobs | null>(null)
  const [answering, setAnswering] = useState(false)
  const look = useCallback(async () => {
    setAnswer(null)
    setAnswer(await window.higgsflow.lookForJobs(run.id).catch(() => NOT_READ))
  }, [run.id])
  useEffect(() => void look(), [look])
  const settle = (answers: ActionInputs['answer_unclear_job'][]) => {
    setAnswering(true)
    void actTogether(answers.map((input) => ({ action: 'answer_unclear_job', input }))).finally(() => setAnswering(false))
  }
  // The Jobs of one Run are alike, so any other of them will do if this one is known by now.
  const take = ({ id, jobId }: FoundJob) => settle([{ id: (unclear.find((job) => job.id === jobId) ?? unclear[0]!).id, higgsfieldId: id }])
  const jobs = useCopy((copy) => copy.rows?.jobs)
  // One that was taken since, here or elsewhere, is no answer any more.
  const found = answer && 'jobs' in answer ? answer.jobs.filter(({ id }) => !jobs?.some((job) => job.higgsfieldId === id)) : []
  const isSinceBackup = unclear.some(({ reason }) => reason === SINCE_BACKUP)
  const { nodes } = useProject()
  const isOnBoard = run.nodeId === '' || nodes.some(({ id }) => id === run.nodeId)
  const goes = !isOnBoard ? 'goes to the Trash, because its node is gone' : run.resultId === null ? 'comes to the node' : 'appears beside the original'
  const sent = `${unclear.length === 1 ? 'It was' : 'They were'} ${isSinceBackup ? 'asked for' : 'sent'} ${timeOf(Math.min(...unclear.flatMap(({ sentAt }) => sentAt ?? [])))}.`
  return (
    <Modal label="Look on Higgsfield">
      <header>Look for “{run.name}” on Higgsfield<button className="icon" title="Close" autoFocus onClick={close}><X /></button></header>
      <div className="unclear" aria-live="polite">
        {!answer && <p className="hint">Looking at the newest ones you have on Higgsfield…</p>}
        {answer && 'unknown' in answer && (
          // Must not look as if nothing was found.
          <>
            <p className="hint note">{answer.unknown}</p>
            <p className="hint">So HiggsFlow could not look, and it is still not known what became of {unclear.length === 1 ? 'it' : 'them'}.</p>
          </>
        )}
        {found.length > 0 && (
          <>
            <p className="hint">
              {sent} Higgsfield has {found.length === 1 ? 'this one' : 'these'} from around that time, with the same model and settings. Take what is
              yours, and its result {goes}.
            </p>
            <ul className="found">{found.map((each) => <FoundCard key={each.id} found={each} off={answering} take={() => take(each)} />)}</ul>
          </>
        )}
        {answer && 'jobs' in answer && (
          <>
            {!found.length && (
              <p className="hint">
                {sent} Higgsfield names nothing {answer.jobs.length > 0 && 'else '}from around that time with the same model and settings. That is no proof
                that nothing was made: it can appear later. Before you generate again, look again in a few minutes.
              </p>
            )}
            {isSinceBackup && <p className="hint note">HiggsFlow looks only around that time. If it waited longer to be sent, look on Higgsfield’s own page too.</p>}
            <AboutLooking answer={answer} />
            <p className="hint">The credits count as used, whatever you answer. An answer cannot be undone.</p>
          </>
        )}
      </div>
      {answer && (
        <div className="answer">
          {'jobs' in answer && (
            <button className="secondary" disabled={answering} onClick={() => settle(unclear.map(({ id }) => ({ id, higgsfieldId: null })))}>
              {found.length ? 'None of these is mine' : 'Do not ask again'}
            </button>
          )}
          {'problem' in answer && <button className="secondary" onClick={() => useView.setState({ dialog: { type: 'higgsfield' } })}>Put this right</button>}
          <button className="secondary" disabled={answering} onClick={() => void look()}>Look again</button>
        </div>
      )}
    </Modal>
  )
}

/** Where HiggsFlow did not look, although it may be there. */
const AboutLooking = ({ answer: { reachesBack, workspace } }: { answer: Extract<FoundJobs, { jobs: FoundJob[] }> }) => (
  <>
    {!reachesBack && <p className="hint note">Higgsfield names only the newest hundred, and they do not go back that far. Look on Higgsfield’s own page too.</p>}
    {workspace !== undefined && (
      <p className="hint">
        HiggsFlow looked only in the workspace {workspace ? `“${workspace}”` : 'without a name'}, which is chosen now. If another one was chosen then,
        choose that one and look again.
      </p>
    )}
  </>
)

const STATES: Record<FoundJob['state'], string> = { 'goes on': 'Being generated', finished: 'Finished', ended: 'Ended without a result' }

/** The user knows it by its picture and its time. */
function FoundCard({ found: { id, madeAt, state, hasPicture }, off, take }: { found: FoundJob; off: boolean; take: () => void }) {
  const [isGone, setIsGone] = useState(false)
  const time = clock(madeAt, 'medium')
  return (
    <li aria-label={`From ${time}`}>
      {hasPicture && !isGone
        ? <img src={foundUrl(id)} alt="" draggable={false} onError={() => setIsGone(true)} />
        : <span className="missing">{state === 'finished' ? 'No picture to show' : STATES[state]}</span>}
      <span className="hint">{time} · {STATES[state]}</span>
      <button className="secondary" disabled={off} onClick={take}>This is mine</button>
    </li>
  )
}
