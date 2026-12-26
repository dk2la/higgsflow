import { ReactFlowProvider } from '@xyflow/react'
import { Check, Command, FileInput, FileOutput, FolderOpen, Images, Keyboard, Layers, Plus, Trash2, X } from 'lucide-react'
import { useEffect, type ReactNode } from 'react'
import type { Rows } from '../../shared/changes'
import { creditsUsed, shownSettings } from '../../shared/runs'
import { Board } from './components/Board'
import { Keys, OpenDialog } from './components/Dialogs'
import { OpenPanel } from './components/Panels'
import { Media } from './components/Media'
import { pressed } from './keys'
import { askToDelete } from './actions/deleteProject'
import { exportProject, importProject } from './actions/projectFiles'
import { addProject, openProject } from './actions/projects'
import { setStatus } from './actions/results'
import { ProjectName } from './components/TextFields'
import { useCopy, useMaybeProject, useModels, useProject, useProjects } from './copy'
import { showInFinder, useFileChecks } from './files'
import { useShortcuts } from './useShortcuts'
import { useView, type Panel } from './view'

const SOURCE = { reading: 'Reading models…', fresh: 'models from Higgsfield', remembered: 'models, Higgsfield CLI not available' }

/** `alone` leaves out what works on the open Project. */
function Sidebar({ alone }: { alone?: boolean }) {
  const projects = useProjects()
  const project = useProject()
  const open = useView((state) => state.panel)
  const count = (status: string) => project.results.filter((result) => result.status === status).length || null
  const toggle = (panel: Panel, icon: ReactNode, name: string, amount: number | null) => (
    <button className={`row ${open === panel ? 'active' : ''}`} aria-pressed={open === panel} onClick={() => useView.setState({ panel: open === panel ? null : panel })}>
      {icon}<span className="grow">{name}</span><span className="count">{amount}</span>
    </button>
  )
  return (
    <nav className="sidebar">
      <div className="heading">Projects
        <span>
          <button className="icon" title="Import project" onClick={() => void importProject()}><FileInput /></button>
          <button className="icon" title="New project" onClick={() => void addProject()}><Plus /></button>
        </span>
      </div>
      <div className="projects">
        {projects.map(({ id, name }) => (
          <button key={id} className={`row ${id === project.id ? 'active' : ''}`} onClick={() => openProject(id)}>
            <span className="grow">{name || 'Untitled project'}</span>
          </button>
        ))}
      </div>
      {!alone && <>
      {toggle('assets', <Images />, 'Assets', count('kept'))}
      {toggle('trash', <Trash2 />, 'Trash', count('trashed'))}
      {toggle('models', <Layers />, 'Model groups', null)}
      <button className="row" onClick={() => useView.setState({ dialog: { type: 'commands' } })}>
        <Command /><span className="grow">Commands</span><Keys keys="mod+k" />
      </button>
      <button className="row" onClick={() => useView.setState({ dialog: { type: 'shortcuts' } })}>
        <Keyboard /><span className="grow">Shortcuts</span><Keys keys="?" />
      </button>
      </>}
    </nav>
  )
}

const close = () => useView.setState({ viewing: null })
const decide = ({ id }: { id: string }, status: 'kept' | 'trashed') => { void setStatus(id, status); close() }

const credits = (amount: number) => `${amount} ${amount === 1 ? 'credit' : 'credits'}`

/** How a Result was made. Nothing for the user's own pictures; older Results do not know everything. */
function Details({ result }: { result: Rows['results'] }) {
  const facts: [name: string, value: string][] = [
    ...(result.modelName ? [['model', result.modelName] as [string, string]] : []),
    ...shownSettings(result.settings),
    ...(result.origin === 'generated' ? [['used', credits(result.credits)] as [string, string]] : []),
  ]
  return (
    <>
      {result.prompt && <p className="prompt">{result.prompt}</p>}
      {facts.length > 0 && <dl className="facts">{facts.map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>}
    </>
  )
}

function Viewer() {
  const id = useView((state) => state.viewing)
  const result = useProject().results.find((each) => each.id === id)
  useEffect(() => {
    if (!result) return
    const onKey = (event: KeyboardEvent) => {
      const key = pressed(event)
      if (key === 'escape') close()
      if (key === 'k') decide(result, 'kept')
      if (key === 'x') decide(result, 'trashed')
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [result])
  if (!result) return null
  return (
    <div className="viewer" role="dialog" aria-label={result.name} onClick={(event) => event.target === event.currentTarget && close()}>
      <div className="card floating">
        <Media result={result} />
        <Details result={result} />
        <div className="actions">
          <button className="secondary" onClick={() => decide(result, 'kept')}><Check />Keep<Keys keys="k" /></button>
          <button className="secondary" onClick={() => decide(result, 'trashed')}><Trash2 />Trash<Keys keys="x" /></button>
          {result.file && <button className="secondary" onClick={() => void showInFinder({ resultId: result.id })}><FolderOpen />Show in Finder</button>}
          <button className="secondary" style={{ marginLeft: 'auto' }} autoFocus onClick={close}><X />Close</button>
        </div>
      </div>
    </div>
  )
}

function Notice() {
  const notice = useView((state) => state.notice)
  if (!notice) return null
  return (
    <div className="notice floating" role="alert">
      <span>{notice}</span>
      <button className="icon" title="Dismiss" onClick={() => useView.setState({ notice: null })}><X /></button>
    </div>
  )
}

function Working() {
  const working = useView((state) => state.working)
  const ready = useView((state) => state.ready)
  return <span role="status">{working.join(' ') || ready}</span>
}

function Shortcuts() {
  useShortcuts()
  return null
}

function Work() {
  const project = useProject()
  useFileChecks()
  const source = useCopy((copy) => copy.models)
  const models = useModels().length
  const spent = creditsUsed(project.runs, project.results)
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
              <span className="demo">Prototype: results and prices are fake</span>
              <span>{source === 'reading' ? SOURCE.reading : `${models} ${SOURCE[source]}`}</span>
              <span>{credits(spent)} used</span>
            </div>
          </div>
          <Board key={project.id} />
        </main>
        <OpenPanel />
        <Viewer />
        <OpenDialog />
        <Notice />
        <Shortcuts />
      </div>
    </ReactFlowProvider>
  )
}

/** The open Project while it is being deleted. What would be changed in it now might be lost. */
function BeingDeleted() {
  return (
    <div className="app">
      <Sidebar alone />
      <main className="work"><div className="start"><Working /></div></main>
      <Notice />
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
      <Notice />
    </div>
  )
}

export function App() {
  const project = useMaybeProject()
  const deleting = useView((state) => state.deleting)
  if (!project) return <Start />
  return deleting.includes(project.id) ? <BeingDeleted /> : <Work />
}
