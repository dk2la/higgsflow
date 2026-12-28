import { Component, type ReactNode } from 'react'
import { Trash2 } from 'lucide-react'
import { projectName } from '../../../shared/names'
import { askToDelete } from '../actions/deleteProject'
import { useOpenRow } from '../copy'
import { useView } from '../view'
import { BudgetDialog } from './Budget'
import { DeleteProject } from './Dialogs'
import { Above, ProjectList, Working } from './Frame'

/**
 * Shows the open Project, or when drawing it fails, a way on. What it cannot draw is saved, so the same would happen at
 * every start: without this the user could not even get to another Project.
 */
export class DrawnOrNot extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false }
  static getDerivedStateFromError(): { failed: boolean } { return { failed: true } }
  override render(): ReactNode {
    return this.state.failed ? <NotDrawn again={() => this.setState({ failed: false })} /> : this.props.children
  }
}

/** Uses nothing of what is on the Board. */
function NotDrawn({ again }: { again: () => void }) {
  const project = useOpenRow()
  const dialog = useView((view) => view.dialog)
  if (!project) return null
  // Something opened over the Board may be what cannot be drawn.
  const tryAgain = () => { useView.setState({ dialog: null, panel: null, viewing: null }); again() }
  return (
    <div className="app">
      <nav className="sidebar"><ProjectList /></nav>
      <main className="work">
        <div className="start">
          <p role="alert">“{projectName(project.name)}” cannot be shown. Nothing in it was changed, and your other projects still work.</p>
          <button className="secondary" onClick={tryAgain}>Try again</button>
          <button className="secondary danger" onClick={() => askToDelete(project.id)}><Trash2 />Delete project</button>
          <Working />
        </div>
      </main>
      {dialog?.type === 'delete' && <DeleteProject id={dialog.projectId} />}
      {dialog?.type === 'budget' && <BudgetDialog id={dialog.projectId} />}
      <Above />
    </div>
  )
}
