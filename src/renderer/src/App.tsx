import { ReactFlowProvider } from '@xyflow/react'
import { Check, Command, Images, Keyboard, Layers, Plus, Trash2, X } from 'lucide-react'
import { useEffect, type ReactNode } from 'react'
import type { Result } from '../../shared/types'
import { Board } from './components/Board'
import { Keys, OpenDialog } from './components/Dialogs'
import { OpenPanel } from './components/Panels'
import { Media } from './components/ResultCard'
import { pressed } from './keys'
import { addProject, loadModels, openProject, renameProject, setStatus, useProject, useStore, type Panel } from './store'
import { useShortcuts } from './useShortcuts'

const SOURCE = { loading: 'Reading models…', higgsfield: 'models from Higgsfield', samples: 'sample models, Higgsfield CLI not available' }

function Sidebar() {
  const projects = useStore((state) => state.projects)
  const project = useProject()
  const open = useStore((state) => state.panel)
  const count = (status: string) => project.results.filter((result) => result.status === status).length || null
  const toggle = (panel: Panel, icon: ReactNode, name: string, amount: number | null) => (
    <button className={`row ${open === panel ? 'active' : ''}`} aria-pressed={open === panel} onClick={() => useStore.setState({ panel: open === panel ? null : panel })}>
      {icon}<span className="grow">{name}</span><span className="count">{amount}</span>
    </button>
  )
  return (
    <nav className="sidebar">
      <div className="heading">Projects<button className="icon" title="New project" onClick={addProject}><Plus /></button></div>
      <div className="projects">
        {projects.map(({ id, name }) => (
          <button key={id} className={`row ${id === project.id ? 'active' : ''}`} onClick={() => openProject(id)}>
            <span className="grow">{name || 'Untitled project'}</span>
          </button>
        ))}
      </div>
      {toggle('assets', <Images />, 'Assets', count('kept'))}
      {toggle('trash', <Trash2 />, 'Trash', count('trashed'))}
      {toggle('models', <Layers />, 'Model groups', null)}
      <button className="row" onClick={() => useStore.setState({ dialog: { type: 'commands' } })}>
        <Command /><span className="grow">Commands</span><Keys keys="mod+k" />
      </button>
      <button className="row" onClick={() => useStore.setState({ dialog: { type: 'shortcuts' } })}>
        <Keyboard /><span className="grow">Shortcuts</span><Keys keys="?" />
      </button>
    </nav>
  )
}

const close = () => useStore.setState({ viewing: null })
const decide = (result: Result, status: 'kept' | 'trashed') => { setStatus(result.id, status); close() }

function Viewer() {
  const id = useStore((state) => state.viewing)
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
        {result.prompt && <p className="prompt">{result.prompt}</p>}
        <div className="actions">
          <button className="secondary" onClick={() => decide(result, 'kept')}><Check />Keep<Keys keys="k" /></button>
          <button className="secondary" onClick={() => decide(result, 'trashed')}><Trash2 />Trash<Keys keys="x" /></button>
          <span style={{ marginInline: 'auto', alignSelf: 'center', color: 'var(--muted)' }}>{result.modelName}</span>
          <button className="secondary" autoFocus onClick={close}><X />Close</button>
        </div>
      </div>
    </div>
  )
}

function Notice() {
  const notice = useStore((state) => state.notice)
  if (!notice) return null
  return (
    <div className="notice floating" role="alert">
      <span>{notice}</span>
      <button className="icon" title="Dismiss" onClick={() => useStore.setState({ notice: null })}><X /></button>
    </div>
  )
}

function Shortcuts() {
  useShortcuts()
  return null
}

export function App() {
  const project = useProject()
  const source = useStore((state) => state.modelSource)
  const models = useStore((state) => state.models.length)
  const spent = project.results.reduce((sum, result) => sum + result.credits, 0)
  useEffect(() => void loadModels(), [])
  return (
    <ReactFlowProvider>
      <div className="app">
        <Sidebar />
        <main className="work">
          <div className="topbar">
            <input className="bare title" aria-label="Project name" value={project.name} onChange={(event) => renameProject(event.target.value)} />
            <div className="status">
              <span className="demo">Prototype: results and prices are fake</span>
              <span>{source === 'loading' ? SOURCE.loading : `${models} ${SOURCE[source]}`}</span>
              <span>{spent} {spent === 1 ? 'credit' : 'credits'} used</span>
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
