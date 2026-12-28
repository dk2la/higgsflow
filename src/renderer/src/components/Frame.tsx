import { FileInput, Plus, X } from 'lucide-react'
import { projectName } from '../../../shared/names'
import { importProject } from '../actions/projectFiles'
import { addProject, openProject } from '../actions/projects'
import { useOpenRow, useProjects } from '../copy'
import { useView } from '../view'
import { Approvals } from './Approvals'

/** What surrounds the Board. None of it looks at what is on the Board, so it can be shown without one. */

export function ProjectList() {
  const projects = useProjects()
  const open = useOpenRow()
  return (
    <>
      <div className="heading">Projects
        <span>
          <button className="icon" title="Import project" onClick={() => void importProject()}><FileInput /></button>
          <button className="icon" title="New project" onClick={() => void addProject()}><Plus /></button>
        </span>
      </div>
      <div className="projects">
        {projects.map(({ id, name }) => (
          <button key={id} className={`row ${id === open?.id ? 'active' : ''}`} onClick={() => openProject(id)}>
            <span className="grow">{projectName(name)}</span>
          </button>
        ))}
      </div>
    </>
  )
}

/** What the user should see whatever they are doing, above everything else. */
export const Above = () => <div className="above"><Approvals /><Notice /></div>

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

export function Working() {
  const working = useView((state) => state.working)
  const ready = useView((state) => state.ready)
  return <span role="status">{working.join(' ') || ready}</span>
}
