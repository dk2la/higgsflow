import { ReactFlowProvider } from '@xyflow/react'
import { Check, Command, FileInput, FileOutput, FolderOpen, Images, Keyboard, Layers, MessageCircle, Plus, Trash2, X } from 'lucide-react'
import { useEffect, type ReactNode } from 'react'
import type { Rows } from '../../shared/changes'
import { creditsUsed, shownSettings } from '../../shared/runs'
import { Board } from './components/Board'
import { Keys, OpenDialog } from './components/Dialogs'
import { OpenPanel } from './components/Panels'
import { Notice, ProjectList, Working } from './components/Frame'
import { Media } from './components/Media'
import { DrawnOrNot } from './components/NotDrawn'
import { pressed } from './keys'
import { askToDelete } from './actions/deleteProject'
import { exportProject, importProject } from './actions/projectFiles'
import { addProject } from './actions/projects'
import { setStatus } from './actions/results'
import { ProjectName } from './components/TextFields'
import { toggleChat } from './chat'
import { useCopy, useModels, useOpenRow, useProject } from './copy'
import { showInFinder, useFileChecks } from './files'
import { useShortcuts } from './useShortcuts'
import { useView, type Panel } from './view'

const SOURCE = { reading: 'Reading models…', fresh: 'models from Higgsfield', remembered: 'models, Higgsfield CLI not available' }

function Sidebar() {
  const project = useProject()
  const open = useView((state) => state.panel)
  const count = (status: string) => project.results.filter((result) => result.status === status).length || null
  const toggle = (panel: Panel, icon: ReactNode, name: string, amount: number | null, press = () => useView.setState({ panel: open === panel ? null : panel })) => (
    <button className={`row ${open === panel ? 'active' : ''}`} aria-pressed={open === panel} onClick={press}>
      {icon}<span className="grow">{name}</span><span className="count">{amount}</span>
    </button>
  )
  return (
    <nav className="sidebar">
      <ProjectList />
      {toggle('assets', <Images />, 'Assets', count('kept'))}
      {toggle('trash', <Trash2 />, 'Trash', count('trashed'))}
      {toggle('models', <Layers />, 'Model groups', null)}
      {toggle('chat', <MessageCircle />, 'Chat', null, toggleChat)}
      <button className="row" onClick={() => useView.setState({ dialog: { type: 'commands' } })}>
        <Command /><span className="grow">Commands</span><Keys keys="mod+k" />
      </button>
      <button className="row" onClick={() => useView.setState({ dialog: { type: 'shortcuts' } })}>
        <Keyboard /><span className="grow">Shortcuts</span><Keys keys="?" />
      </button>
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
      // The chat stays beside it, and the user can write there.
      const target = event.target as HTMLElement
      if (target.matches('input, textarea')) return key === 'escape' ? target.blur() : undefined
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
      <nav className="sidebar"><ProjectList /></nav>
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
  const open = useOpenRow()
  const deleting = useView((state) => state.deleting)
  if (!open) return <Start />
  // By Project, so that another one is drawn even when this one cannot be.
  return deleting.includes(open.id) ? <BeingDeleted /> : <DrawnOrNot key={open.id}><Work /></DrawnOrNot>
}
