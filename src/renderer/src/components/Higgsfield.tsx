import { Check } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { inCreditsLeft } from '../../../shared/credits'
import { EXAMPLE_ID } from '../../../shared/example'
import { PROBLEM_NAMES, type HiggsfieldProblem, type HiggsfieldState, type Workspace } from '../../../shared/higgsfield'
import { useCopy, useModels, useOpenRow } from '../copy'
import { endFirstStart } from '../firstStart'
import { checkHiggsfield, chooseWorkspace, lookForCli, signIn, stopSigningIn, useHiggsfield, usePayingWorkspace } from '../higgsfield'
import { useView } from '../view'
import { Modal } from './Modal'
import { Piece } from './Piece'

/** From Higgsfield's own instructions: https://github.com/higgsfield-ai/cli */
const SCRIPT = 'curl -fsSL https://raw.githubusercontent.com/higgsfield-ai/cli/main/install.sh | sh'
/** The first works on every Mac. */
const WAYS = [
  { name: 'With Higgsfield’s own script', install: SCRIPT, update: SCRIPT },
  { name: 'With Homebrew', install: 'brew install higgsfield-ai/tap/higgsfield', update: 'brew update && brew upgrade higgsfield' },
  { name: 'With npm', install: 'npm install -g @higgsfield/cli', update: 'npm install -g @higgsfield/cli@latest' },
]

const Command = ({ to, name, ...way }: { to: 'install' | 'update' } & typeof WAYS[number]) => <Piece label={name} text={way[to]} />
/** The user knows how they installed it. */
const UpdateCommands = () => WAYS.map((way) => <Command key={way.name} to="update" {...way} />)
/** One command is enough for whoever has none of the other programs. */
function InstallCommands() {
  const [first, ...others] = WAYS
  return (
    <>
      <Command to="install" {...first!} />
      <details>
        <summary>With Homebrew or npm</summary>
        {others.map((way) => <Command key={way.name} to="install" {...way} />)}
      </details>
    </>
  )
}

/** A button for what may take a moment. */
function Look({ name, look }: { name: string; look: () => Promise<void> }) {
  const [looking, setLooking] = useState(false)
  const press = () => { setLooking(true); void look().finally(() => setLooking(false)) }
  return <button className="secondary" disabled={looking} onClick={press}>{looking ? 'Looking…' : name}</button>
}

const showPrograms = () => useView.setState({ dialog: { type: 'programs' } })

function GetCli({ problem }: { problem: HiggsfieldProblem }) {
  useEffect(() => {
    // The user comes back, perhaps after installing it in a folder that only a new shell knows.
    const look = () => void lookForCli()
    window.addEventListener('focus', look)
    return () => window.removeEventListener('focus', look)
  }, [])
  return (
    <>
      <p className="hint note">{problem.words}</p>
      {problem.kind === 'no-cli' && (
        <>
          <p className="hint">
            HiggsFlow reaches Higgsfield through this program, which Higgsfield makes. To install it, open the Terminal app of
            your Mac, paste this line and press Return. It may ask for the password of your Mac.
          </p>
          <InstallCommands />
          <p className="hint">Then come back: HiggsFlow notices when it is there.</p>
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
      <UpdateCommands />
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

/** What the user has to do about each problem. */
const TO_DO: Record<HiggsfieldProblem['kind'], string> = {
  ...PROBLEM_NAMES,
  'no-cli': 'Install Higgsfield’s CLI',
  'cli-moved': 'Choose Higgsfield’s CLI again',
  'too-old': 'Update Higgsfield’s CLI',
  'signed-out': 'Sign in to Higgsfield',
  'no-workspace': 'Choose a workspace',
}

function How({ problem, workspaces }: { problem: HiggsfieldProblem; workspaces: Workspace[] }) {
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

/** Why the last try did not work. */
function Refused() {
  const refused = useHiggsfield((higgsfield) => higgsfield.refused)
  return refused && <p className="hint note" role="alert">That did not work: {refused}</p>
}

/**
 * The first thing that is missing or wrong, and what the user can do about it: a step for a new user, a problem for all others.
 * It goes when it is done, and the next one takes its place.
 */
function NextStep({ problem, workspaces }: { problem: HiggsfieldProblem; workspaces: Workspace[] }) {
  return (
    <>
      <h2>{TO_DO[problem.kind]}</h2>
      <Refused />
      <How problem={problem} workspaces={workspaces} />
    </>
  )
}

const NOT_OURS = 'HiggsFlow is not made by Higgsfield.'

function Version({ version, untested }: HiggsfieldState) {
  if (!untested) return version && <p className="hint">Higgsfield’s CLI {version}</p>
  return (
    <>
      <p className="hint note">
        HiggsFlow was not tested with {version ? `version ${version}` : 'this version'} of Higgsfield’s CLI, which is {untested}.
        If something fails without a clear reason, this may be why.
        {untested === 'newer' ? ' A newer HiggsFlow may know it.' : ' To update it, copy the line for the way you installed it into the Terminal app of your Mac:'}
      </p>
      {untested === 'older' && <UpdateCommands />}
    </>
  )
}

/** What the place shows, under its heading. */
export function HiggsfieldNow() {
  const state = useHiggsfield((higgsfield) => higgsfield.state)
  useEffect(() => void checkHiggsfield(), [])
  if (!state) return <p className="hint">Asking Higgsfield…</p>
  const { problem, workspaces } = state
  return (
    <div className="higgsfield">
      {problem
        ? <NextStep problem={problem} workspaces={workspaces} />
        : <><p className="hint">HiggsFlow is connected to Higgsfield.</p><Refused /><ChooseWorkspace workspaces={workspaces} /></>}
      {problem?.kind !== 'too-old' && <Version {...state} />}
      <p className="hint">{NOT_OURS}</p>
    </div>
  )
}

/** All that a new user may have to do, in this order. */
const STEPS = ['no-cli', 'signed-out', 'no-workspace'] as const
const ORDER = Object.keys(PROBLEM_NAMES)

/**
 * Leads a new user through what HiggsFlow needs. What is done already is not in it. Unlike a dialog, Escape and a click beside it
 * leave it open: only the user can say that they skip it.
 */
export function FirstStart() {
  const state = useHiggsfield((higgsfield) => higgsfield.state)
  const seesExample = useOpenRow()?.id === EXAMPLE_ID
  const heading = useRef<HTMLElement>(null)
  // The keys no longer go to the Board behind it.
  useEffect(() => heading.current?.focus(), [])
  const problem = state?.problem
  if (!problem) return null
  const later = STEPS.filter((step) => ORDER.indexOf(step) > ORDER.indexOf(problem.kind))
  return (
    <Modal label="Welcome to HiggsFlow">
      <header ref={heading} tabIndex={-1}>Welcome to HiggsFlow</header>
      <div className="higgsfield">
        <p className="hint">
          To generate, HiggsFlow needs Higgsfield’s CLI, a small program on your Mac, and a subscription at Higgsfield. {NOT_OURS}
        </p>
        <ol>
          <li aria-current="step"><NextStep problem={problem} workspaces={state.workspaces} /></li>
          {later.map((step) => <li key={step}><h2>{TO_DO[step]}{step === 'no-workspace' && ', if you have several'}</h2></li>)}
        </ol>
      </div>
      <div className="answer">
        <p className="hint">Everything else works without it. You find this again when you generate, and in the Help menu.</p>
        <button className="secondary" onClick={endFirstStart}>{seesExample ? 'Skip and look at the example' : 'Skip for now'}</button>
      </div>
    </Modal>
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
