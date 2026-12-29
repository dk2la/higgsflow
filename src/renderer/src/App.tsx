import { ReactFlowProvider } from '@xyflow/react'
import {
  Activity, Check, ChevronLeft, ChevronRight, CircleQuestionMark, Command, FileInput, FileOutput, FolderOpen, Images, Keyboard, Layers, MessageCircle, Plug, Plus,
  SquareArrowOutUpRight, Trash2, WandSparkles, X,
} from 'lucide-react'
import { useEffect, useRef, type ReactNode } from 'react'
import type { Rows } from '../../shared/changes'
import { inCredits } from '../../shared/credits'
import { opensInBlender } from '../../shared/media'
import { askedInTrash, creditsUsed, lackingOf, shownSettings } from '../../shared/runs'
import { Board } from './components/Board'
import { BudgetLeft } from './components/Budget'
import { AppDialog, Keys, OpenDialog } from './components/Dialogs'
import { OpenPanel } from './components/Panels'
import { Above, ProjectList, Working } from './components/Frame'
import { CreditsLeft, HiggsfieldStatus } from './components/Higgsfield'
import { Media } from './components/Media'
import { DrawnOrNot } from './components/NotDrawn'
import { PlayerControls, toTheFrame } from './components/Player'
import { pressed } from './keys'
import { askToDelete } from './actions/deleteProject'
import { exportProject, importProject } from './actions/projectFiles'
import { addProject } from './actions/projects'
import { setStatus } from './actions/results'
import { ProjectName } from './components/TextFields'
import { UpdateStatus } from './components/Updates'
import { ViewerControls } from './components/Viewer3d'
import { AboutWork, canBeWorkedOn, workOn } from './components/WorkOnResult'
import { openInBlender } from './blender'
import { toggleChat } from './chat'
import { useCopy, useOpenRow, usePart, useProject, useVoices } from './copy'
import { showInFinder, useFileChecks } from './files'
import { pressForPlayer, viewLarge } from './player'
import { lookAtChangedFiles, useCanPlay, useCanTurn } from './previews'
import { useShortcuts } from './useShortcuts'
import { useView, type Panel } from './view'
import { pressForViewer } from './viewer3d'

function Sidebar() {
  const { kept, trashed, isAsking } = usePart((project) => {
    const count = (status: string) => project.results.filter((result) => result.status === status).length || null
    return { kept: count('kept'), trashed: count('trashed'), isAsking: askedInTrash(project).length > 0 }
  })
  const open = useView((state) => state.panel)
  const toggle = (panel: Panel, icon: ReactNode, name: string, amount: ReactNode, press = () => useView.setState({ panel: open === panel ? null : panel })) => (
    <button className={`row ${open === panel ? 'active' : ''}`} aria-pressed={open === panel} onClick={press}>
      {icon}<span className="grow">{name}</span><span className="count">{amount}</span>
    </button>
  )
  return (
    <nav className="sidebar">
      <ProjectList />
      {toggle('assets', <Images />, 'Assets', kept)}
      {toggle('trash', <Trash2 />, 'Trash', isAsking
        ? <span className="note" role="img" title="There is a question about something you paid for"><CircleQuestionMark /></span> : trashed)}
      {toggle('models', <Layers />, 'Model groups', null)}
      {toggle('activity', <Activity />, 'Activity', null)}
      {toggle('chat', <MessageCircle />, 'Chat', null, toggleChat)}
      <button className="row" onClick={() => useView.setState({ dialog: { type: 'agents' } })}>
        <Plug /><span className="grow">Connect an agent</span>
      </button>
      <button className="row" onClick={() => useView.setState({ dialog: { type: 'commands' } })}>
        <Command /><span className="grow">Commands</span><Keys keys="mod+k" />
      </button>
      <button className="row" onClick={() => useView.setState({ dialog: { type: 'shortcuts' } })}>
        <Keyboard /><span className="grow">Shortcuts</span><Keys keys="?" />
      </button>
      <UpdateStatus />
    </nav>
  )
}

const close = () => useView.setState({ viewing: null })
const go = (variant: { id: string } | undefined) => { if (variant) viewLarge(variant.id) }
const decide = ({ id }: { id: string }, status: 'kept' | 'trashed') => { void setStatus(id, status); close() }

/** How a Result was made. Nothing for the user's own files; older Results do not know everything. */
function Details({ result }: { result: Rows['results'] }) {
  const { cameFrom } = result
  const { nodes, results, jobs } = useProject()
  const lacking = lackingOf(result, jobs)
  const original = results.find(({ id }) => id === cameFrom?.resultId)
  const source = original?.name
  const voices = useVoices()
  // One of another account is known only from the Node it is chosen on.
  const nameOfVoice = (id: string) => voices.find((voice) => voice.id === id)?.name ?? nodes.find(({ voice }) => voice?.id === id)?.voice?.name
  const facts: [name: string, value: ReactNode][] = [
    ...(cameFrom?.moment !== undefined ? [['frame of', `${source ?? 'a video that is gone'}, at ${toTheFrame(cameFrom.moment)}`] as [string, string]] : []),
    ...(cameFrom?.view ? [['view of', source ?? 'a 3D model that is gone'] as [string, string]] : []),
    ...(original && cameFrom?.action ? [[
      cameFrom.action === 'upscale_result' ? 'upscaled from' : 'background removed from',
      <button key="original" className="inline" title="View the original" onClick={() => viewLarge(original.id)}>{original.name}</button>,
    ] as [string, ReactNode]] : []),
    ...(result.modelName ? [['model', result.modelName] as [string, string]] : []),
    ...shownSettings(result.settings, nameOfVoice),
    ...(lacking ? [['incomplete', lacking] as [string, string]] : []),
    ...(result.origin === 'generated' ? [['used', result.practice ? 'no credits, only practice' : inCredits(result.credits)] as [string, string]] : []),
  ]
  return (
    <>
      {result.prompt && <p className="prompt">{result.prompt}</p>}
      {facts.length > 0 && <dl className="facts">{facts.map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>}
    </>
  )
}

/** A Result with the others of its Node, in the order in which the Node shows them. Those in the Trash are among themselves. */
function variantsOf(result: Rows['results'], results: Rows['results'][]): Rows['results'][] {
  if (!result.nodeId) return [result]
  const isTrashed = result.status === 'trashed'
  return results.filter((each) => each.nodeId === result.nodeId && (each.status === 'trashed') === isTrashed).toReversed()
}

function Viewer() {
  const id = useView((state) => state.viewing)
  const { results } = useProject()
  const result = results.find((each) => each.id === id)
  return result ? <Large result={result} variants={variantsOf(result, results)} /> : null
}

function Large({ result, variants }: { result: Rows['results']; variants: Rows['results'][] }) {
  const card = useRef<HTMLDivElement>(null)
  const canPlay = useCanPlay(result)
  const canTurn = useCanTurn(result)
  const at = variants.indexOf(result)
  const [previous, next] = [variants[at - 1], variants[at + 1]]
  useEffect(() => card.current!.focus(), [])
  useEffect(() => {
    const does = (key: string, held: boolean): boolean => {
      if (pressForPlayer(key, held) || pressForViewer(key, held)) return true
      if (key === 'escape') close()
      else if (key === 'k') decide(result, 'kept')
      else if (key === 'x') decide(result, 'trashed')
      else if (key === 'arrowup') go(previous)
      else if (key === 'arrowdown') go(next)
      else return false
      return true
    }
    const onKey = (event: KeyboardEvent) => {
      const key = pressed(event)
      const target = event.target as HTMLElement
      // A dialog over it has the keys.
      if (event.defaultPrevented || useView.getState().dialog) return
      // The chat stays beside it and Approvals above it, and the user can write there.
      if (target.matches('textarea, .approval input')) return key === 'escape' ? target.blur() : undefined
      if (key === 'space' && target.matches('button')) return // presses that button
      if (!does(key, event.repeat)) return
      event.preventDefault()
      event.stopPropagation()
    }
    // Before anything on the page hears of it, such as the Board or the control that has the focus.
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [result, previous, next])
  return (
    <div className="viewer" role="dialog" aria-label={result.name} onClick={(event) => event.target === event.currentTarget && close()}>
      <div
        className="card floating" tabIndex={-1} ref={card}
        // A click on a button leaves the keys to the player or viewer: Space would press the button again.
        onMouseDown={(event) => { if ((event.target as Element).closest('button')) event.preventDefault() }}
      >
        <Media key={result.id} result={result} playing />
        {canPlay && <PlayerControls result={result} />}
        {canTurn && <ViewerControls />}
        <Details result={result} />
        <AboutWork result={result} />
        <div className="actions">
          <button className="secondary" onClick={() => decide(result, 'kept')}><Check />Keep<Keys keys="k" /></button>
          <button className="secondary" onClick={() => decide(result, 'trashed')}><Trash2 />Trash<Keys keys="x" /></button>
          {result.file && <button className="secondary" onClick={() => void showInFinder({ resultId: result.id })}><FolderOpen />Show in Finder</button>}
          {canBeWorkedOn(result) && (
            <button className="secondary" title="Upscale or remove background" onClick={() => workOn(result)}><WandSparkles />Upscale, background…</button>
          )}
          {opensInBlender(result) && <button className="secondary" onClick={() => void openInBlender(result.id)}><SquareArrowOutUpRight />Open in Blender</button>}
          <span className="variants">
            {variants.length > 1 && (
              <>
                <button className="icon" title="Previous variant (↑)" disabled={!previous} onClick={() => go(previous)}><ChevronLeft /></button>
                {at + 1} of {variants.length}
                <button className="icon" title="Next variant (↓)" disabled={!next} onClick={() => go(next)}><ChevronRight /></button>
              </>
            )}
          </span>
          <button className="secondary" onClick={close}><X />Close</button>
        </div>
      </div>
    </div>
  )
}

function Shortcuts() {
  useShortcuts()
  return null
}

function Work() {
  const project = usePart(({ id, name, runs, jobs }) => ({ id, name, spent: creditsUsed(runs, jobs) }))
  useFileChecks(lookAtChangedFiles)
  return (
    <ReactFlowProvider>
      <div className="app">
        <Sidebar />
        <main className="work">
          <div className="topbar">
            <ProjectName key={project.id} id={project.id} name={project.name} />
            <button className="icon" title="Show project in Finder" onClick={() => void showInFinder({ projectId: project.id })}><FolderOpen /></button>
            <button className="icon" title="Export project" onClick={() => void exportProject()}><FileOutput /></button>
            <button className="icon" title="Delete project" onClick={() => askToDelete(project.id)}><Trash2 /></button>
            <div className="status">
              <Working />
              <HiggsfieldStatus />
              <CreditsLeft />
              <span title="In this project">{inCredits(project.spent)} used</span>
              <BudgetLeft id={project.id} />
            </div>
          </div>
          <Board key={project.id} />
        </main>
        <OpenPanel />
        <Viewer />
        <OpenDialog />
        <Above />
        <Shortcuts />
      </div>
    </ReactFlowProvider>
  )
}

/** The open Project while it is being deleted. What would be changed in it now might be lost. */
function BeingDeleted() {
  return (
    <div className="app">
      <nav className="sidebar"><ProjectList /></nav>
      <main className="work"><div className="start"><Working /></div></main>
      <Above />
    </div>
  )
}

/** Stands in for the Board before the data is there and when there is no Project. */
function Start() {
  const { rows, failure } = useCopy()
  return (
    <div className="start">
      {failure && <p role="alert">{failure}</p>}
      {!rows && !failure && <p>Opening your projects…</p>}
      {rows && <><p>There is no project.</p><button className="secondary" onClick={() => void addProject()}><Plus />New project</button><button className="secondary" onClick={() => void importProject()}><FileInput />Import project</button></>}
      <Working />
      <Above />
      {rows && <AppDialog />}
    </div>
  )
}

export function App() {
  const open = useOpenRow()
  const deleting = useView((state) => state.deleting)
  if (!open) return <Start />
  // By Project, so that another one is drawn even when this one cannot be.
  return deleting.includes(open.id) ? <BeingDeleted /> : <DrawnOrNot key={open.id}><Work /></DrawnOrNot>
}
