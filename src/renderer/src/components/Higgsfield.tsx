import { Check } from 'lucide-react'
import { useEffect, useState } from 'react'
import { inCreditsLeft } from '../../../shared/credits'
import { PROBLEM_NAMES, type HiggsfieldProblem, type HiggsfieldState, type Workspace } from '../../../shared/higgsfield'
import { useCopy, useModels } from '../copy'
import { checkHiggsfield, chooseWorkspace, lookForCli, signIn, stopSigningIn, useHiggsfield, usePayingWorkspace } from '../higgsfield'
import { useView } from '../view'

/** From Higgsfield's own instructions: https://github.com/higgsfield-ai/cli */
const SCRIPT = 'curl -fsSL https://raw.githubusercontent.com/higgsfield-ai/cli/main/install.sh | sh'
const WAYS = [
  { name: 'With Homebrew', install: 'brew install higgsfield-ai/tap/higgsfield', update: 'brew update && brew upgrade higgsfield' },
  { name: 'With npm', install: 'npm install -g @higgsfield/cli', update: 'npm install -g @higgsfield/cli@latest' },
  { name: 'Without either', install: SCRIPT, update: SCRIPT },
]

function Commands({ to }: { to: 'install' | 'update' }) {
  return <dl className="commands">{WAYS.map((way) => <div key={way.name}><dt>{way.name}</dt><dd><code>{way[to]}</code></dd></div>)}</dl>
}

/** A button for what may take a moment. */
function Look({ name, look }: { name: string; look: () => Promise<void> }) {
  const [looking, setLooking] = useState(false)
  const press = () => { setLooking(true); void look().finally(() => setLooking(false)) }
  return <button className="secondary" disabled={looking} onClick={press}>{looking ? 'Looking…' : name}</button>
}

const showPrograms = () => useView.setState({ dialog: { type: 'programs' } })

function GetCli({ problem }: { problem: HiggsfieldProblem }) {
  return (
    <>
      {problem.kind === 'no-cli' && (
        <>
          <p className="hint">
            HiggsFlow reaches Higgsfield through this small program, which Higgsfield makes. To install it, copy one of these
            lines into the Terminal app of your Mac:
          </p>
          <Commands to="install" />
          <p className="hint">Then come back: HiggsFlow notices when it is there. Until then you can go on working on your boards.</p>
        </>
      )}
      <div className="answer">
        <button className="secondary" onClick={showPrograms}>Installed programs</button>
        <Look name="Look again" look={lookForCli} />
      </div>
    </>
  )
}

function UpdateCli({ problem }: { problem: HiggsfieldProblem }) {
  return (
    <>
      <p className="hint">Higgsfield does not take this version of its CLI any more. To update it, copy the line for the way you installed it into the Terminal app of your Mac:</p>
      <Commands to="update" />
      <p className="hint words">{problem.words}</p>
      <div className="answer"><Look name="Look again" look={checkHiggsfield} /></div>
    </>
  )
}

function SignIn() {
  const { signingIn } = useHiggsfield()
  return (
    <>
      <p className="hint">
        {signingIn
          ? 'Finish signing in in your browser, then come back here.'
          : 'Higgsfield’s own page opens in your browser. HiggsFlow never sees your password. You are then signed in for Higgsfield’s CLI in the terminal too.'}
      </p>
      <div className="answer">
        {signingIn
          ? <button className="secondary" onClick={() => void stopSigningIn()}>Cancel</button>
          : <button className="primary" onClick={() => void signIn()}>Sign in</button>}
      </div>
    </>
  )
}

const NO_NAME = 'Workspace without a name'

function ChooseWorkspace({ workspaces }: { workspaces: Workspace[] }) {
  /** The one that was pressed, until Higgsfield's CLI has it. */
  const [choosing, setChoosing] = useState<string | null>(null)
  const choose = (id: string) => { setChoosing(id); void chooseWorkspace(id).finally(() => setChoosing(null)) }
  if (!workspaces.length) return <p className="hint">Higgsfield names no workspace for your account.</p>
  return (
    <>
      <p className="hint">Higgsfield takes the credits from the workspace you choose. Its CLI remembers it, so it also applies when you use it in the terminal.</p>
      <div className="workspaces" role="radiogroup" aria-label="Workspace">
        {workspaces.map(({ id, name, plan, credits, chosen }) => (
          <button key={id} className="row" role="radio" aria-checked={chosen} disabled={choosing !== null} onClick={() => choose(id)}>
            <span className="grow">{name || NO_NAME} <small>{plan}</small></span>
            {credits !== null && <span className="count">{inCreditsLeft(credits)} left</span>}
            {chosen && <Check />}
          </button>
        ))}
      </div>
    </>
  )
}

/** What the user can do about the first thing that is wrong. Each part goes when its problem is solved, and the next one comes. */
export function PutRight({ problem, workspaces }: { problem: HiggsfieldProblem; workspaces: Workspace[] }) {
  switch (problem.kind) {
    case 'no-cli': case 'cli-moved': return <GetCli problem={problem} />
    case 'too-old': return <UpdateCli problem={problem} />
    case 'signed-out': return <SignIn />
    case 'no-workspace': return <ChooseWorkspace workspaces={workspaces} />
    case 'no-connection': return (
      <>
        <p className="hint">HiggsFlow cannot reach Higgsfield. It tries again by itself, and you can go on working on your boards.</p>
        <div className="answer"><Look name="Try again" look={checkHiggsfield} /></div>
      </>
    )
    case 'other': return (
      <>
        <p className="hint words">{problem.words}</p>
        <div className="answer"><Look name="Try again" look={checkHiggsfield} /></div>
      </>
    )
  }
}

function Version({ version, untested }: HiggsfieldState) {
  if (!untested) return version && <p className="hint">Higgsfield’s CLI {version}</p>
  return (
    <>
      <p className="hint note">
        HiggsFlow was not tested with {version ? `version ${version}` : 'this version'} of Higgsfield’s CLI, which is {untested}.
        If something fails without a clear reason, this may be why.
        {untested === 'newer' ? ' A newer HiggsFlow may know it.' : ' To update it, copy the line for the way you installed it into the Terminal app of your Mac:'}
      </p>
      {untested === 'older' && <Commands to="update" />}
    </>
  )
}

/** What the place shows, under its heading. */
export function HiggsfieldNow() {
  const { state, refused } = useHiggsfield()
  useEffect(() => void checkHiggsfield(), [])
  if (!state) return <p className="hint">Asking Higgsfield…</p>
  const { problem, workspaces } = state
  // What the app says itself when it looks for the CLI is more exact.
  const isAboutCli = problem?.kind === 'no-cli' || problem?.kind === 'cli-moved'
  return (
    <div className="higgsfield">
      {problem
        ? <p className="hint note">{isAboutCli ? problem.words : `${PROBLEM_NAMES[problem.kind]}.`}</p>
        : <p className="hint">HiggsFlow is connected to Higgsfield.</p>}
      {refused && <p className="hint note" role="alert">That did not work: {refused}</p>}
      {problem ? <PutRight problem={problem} workspaces={workspaces} /> : <ChooseWorkspace workspaces={workspaces} />}
      {problem?.kind !== 'too-old' && <Version {...state} />}
    </div>
  )
}

const open = () => useView.setState({ dialog: { type: 'higgsfield' } })

/** The Credits left in the workspace that pays. Nothing while nobody knows, for example without a connection. */
export function CreditsLeft() {
  const paying = usePayingWorkspace()
  if (paying?.credits === undefined || paying.credits === null) return null
  return <button title={`In ${paying.name ? `“${paying.name}”` : 'your workspace'} at Higgsfield`} onClick={open}>{inCreditsLeft(paying.credits)} left</button>
}

/** Says in a few words how things stand with Higgsfield, and opens the place that says more. */
export function HiggsfieldStatus() {
  const state = useHiggsfield((higgsfield) => higgsfield.state)
  const source = useCopy((copy) => copy.models)
  const models = useModels().length
  const wrong = state?.problem ? PROBLEM_NAMES[state.problem.kind] : state?.untested && source !== 'reading' ? 'Untested version of Higgsfield’s CLI' : null
  const read = { reading: 'Reading models…', fresh: `${models} models from Higgsfield`, remembered: `${models} models from an earlier time` }[source]
  return (
    <button className={wrong ? 'note' : undefined} onClick={open}>{wrong ?? read}</button>
  )
}
