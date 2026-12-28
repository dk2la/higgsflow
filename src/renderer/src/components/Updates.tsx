import { CircleArrowUp, X } from 'lucide-react'
import type { Release, UpdateState } from '../../../shared/updates'
import { showUpdates, useUpdates } from '../updates'
import { useView } from '../view'
import { Markdown } from './Markdown'
import { close, Modal } from './Modal'

/** Says in a few words that there is a newer version, and opens the place that says more. Nothing while there is none. */
export function UpdateStatus() {
  const state = useUpdates((updates) => updates.state)
  if (!state?.release) return null
  const { version } = state.release
  const words = {
    none: `Version ${version} is available`, looking: `Version ${version} is available`, downloading: `Downloading ${version}…`,
    checking: `Downloading ${version}…`, ready: `Version ${version} is ready`, waiting: 'Restarting soon…',
  }[state.step]
  return <button className="row update" onClick={showUpdates}><CircleArrowUp /><span className="grow">{words}</span></button>
}

const Page = ({ release, children }: { release: Release; children: string }) =>
  <button className="secondary" onClick={() => window.higgsflow.openLink(release.page)}>{children}</button>

/** How far the newer version is, and what the user can do with it now. */
function Install({ release, state: { step, downloaded, problem } }: { release: Release; state: UpdateState }) {
  const stop = <button className="secondary" onClick={() => void window.higgsflow.stopUpdate()}>Cancel</button>
  if (step === 'downloading' || step === 'checking') return (
    <>
      <div className="download">
        <span className="progress" role="progressbar" aria-label="Download" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(downloaded * 100)}>
          <i style={{ transform: `scaleX(${downloaded})` }} />
        </span>
        <span className="count">{step === 'checking' ? 'Checking…' : `${Math.round(downloaded * 100)} %`}</span>
      </div>
      <p className="hint">You can go on working meanwhile.</p>
      <div className="answer">{step === 'downloading' && stop}</div>
    </>
  )
  if (step === 'ready') return (
    <>
      <p className="hint">HiggsFlow {release.version} is installed when you quit HiggsFlow, or now with a restart. Either way, what still waits for its turn is not sent any more.</p>
      <div className="answer"><button className="primary" onClick={() => void window.higgsflow.restartToUpdate()}>Restart now</button></div>
    </>
  )
  if (step === 'waiting') return (
    <>
      <p className="hint" role="status">HiggsFlow restarts as soon as what is being sent, exported or imported is done.</p>
      <div className="answer">{stop}</div>
    </>
  )
  return (
    <>
      <p className="hint">Your data is backed up before a new version changes its form.</p>
      <div className="answer">
        <Page release={release}>{problem ? 'Download it by hand' : 'Its page at GitHub'}</Page>
        <button className="primary" disabled={step === 'looking'} onClick={() => void window.higgsflow.installUpdate()}>Download and install</button>
      </div>
    </>
  )
}

const timeOf = (at: number) => new Date(at).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })

/** What HiggsFlow knows about newer versions, and when it looks for them. */
function Newer({ state }: { state: UpdateState }) {
  const { release, step, problem, lookedAt, looksByItself } = state
  return (
    <>
      {release && (
        <>
          <h2>HiggsFlow {release.version} is available</h2>
          {release.news.trim() && <div className="news"><Markdown text={release.news} /></div>}
        </>
      )}
      {!release && lookedAt !== null && <p className="hint">This is the newest version. HiggsFlow looked on {timeOf(lookedAt)}.</p>}
      {problem && <p className="hint note" role="alert">{problem}</p>}
      {release && <Install release={release} state={state} />}
      <div className="looking">
        <label>
          <input type="checkbox" checked={looksByItself} onChange={(event) => void window.higgsflow.lookForUpdatesByItself(event.target.checked)} />
          Look for new versions at start and once a day
        </label>
        <button className="secondary" disabled={step !== 'none'} onClick={() => void window.higgsflow.lookForUpdate()}>
          {step === 'looking' ? 'Looking…' : 'Look now'}
        </button>
      </div>
      <p className="hint">HiggsFlow asks GitHub, and tells it nothing about you, your Mac or your projects.</p>
    </>
  )
}

/** The dialog with the version. It stands beside everything else, so it also opens when there is no Project or the data does not open. */
export function Updates() {
  const open = useView((view) => view.dialog?.type === 'updates')
  const state = useUpdates((updates) => updates.state)
  if (!open || !state) return null
  return (
    <Modal label="Version and updates">
      <header>HiggsFlow {state.version}<button className="icon" title="Close" autoFocus onClick={close}><X /></button></header>
      <div className="updates">
        {state.fromSource
          ? <p className="hint">This copy was made from the source, without the certificate that new versions are compared with. So it does not look for them and cannot replace itself: get the newer source, or install HiggsFlow from its page at GitHub.</p>
          : <Newer state={state} />}
      </div>
    </Modal>
  )
}
