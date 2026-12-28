import { useReactFlow } from '@xyflow/react'
import { Trash2, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { PROGRAM_IDS, PROGRAM_NAMES, type ProgramPlace } from '../../../shared/programs'
import { unsettled } from '../../../shared/runs'
import { KINDS, type MediaKind, type ModelGroup } from '../../../shared/types'
import { commands, type Command } from '../commands'
import { keycaps } from '../keys'
import { deleteProject } from '../actions/deleteProject'
import { changeGroup } from '../actions/modelGroups'
import { openProject } from '../actions/projects'
import { useCopy, useModelGroups, useModels, useProject, useProjects } from '../copy'
import { chooseProgram, findPrograms, forgetProgram, lookAgain, usePrograms } from '../programs'
import { useView } from '../view'
import { BudgetDialog } from './Budget'
import { ConnectAgent } from './ConnectAgent'
import { FirstStart, HiggsfieldNow } from './Higgsfield'
import { KIND_LABEL, KindIcon } from './kinds'
import { close, Modal } from './Modal'
import { NoBlender } from './NoBlender'
import { SearchList, type Section } from './SearchList'
import { UnclearJobs } from './UnclearJobs'
import { UndoMessageDialog } from './UndoMessage'
import { UndoPart } from './UndoPart'
import { WorkOnResult } from './WorkOnResult'

export const Keys = ({ keys }: { keys: string }) => (
  <span className="keys" aria-hidden="true">{keycaps(keys).map((cap) => <kbd key={cap}>{cap}</kbd>)}</span>
)

const GROUPS: Command['group'][] = ['Selected node', 'Add a node', 'Changes', 'Large view', 'Go to']

function CommandMenu() {
  const flow = useReactFlow()
  const projects = useProjects()
  const project = useProject()
  // Fixed when the menu opens: by then the focus has moved, but the selection has not.
  const [available] = useState(() => commands(flow).filter((command) => command.run && command.name !== 'Command menu'))
  const pick = (run: () => void) => () => { close(); run() }
  const sections: Section[] = [
    ...GROUPS.map((group) => ({
      title: group,
      items: available.filter((command) => command.group === group).map((command) => ({
        id: command.name,
        text: `${command.name} ${group}`,
        pick: pick(command.run!),
        content: <><span className="grow">{command.name}</span>{command.keys && <Keys keys={command.keys} />}</>,
      })),
    })),
    {
      title: 'Nodes',
      items: project.nodes.map((node) => ({
        id: node.id,
        text: `${node.name} ${node.kind}`,
        pick: pick(() => useView.setState({ added: { id: node.id, edit: false } })),
        content: <><KindIcon kind={node.kind} /><span className="grow">{node.name}</span></>,
      })),
    },
    {
      title: 'Projects',
      items: projects.filter((each) => each.id !== project.id).map((each) => ({
        id: each.id,
        text: `${each.name} project`,
        pick: pick(() => openProject(each.id)),
        content: <span className="grow">{each.name || 'Untitled project'}</span>,
      })),
    },
  ]
  return <Modal label="Command menu"><SearchList label="Type a command or a node’s name" sections={sections} empty="" /></Modal>
}

function Shortcuts() {
  const flow = useReactFlow()
  const [all] = useState(() => commands(flow).filter((command) => command.keys))
  return (
    <Modal label="Keyboard shortcuts">
      <header>Keyboard shortcuts<button className="icon" title="Close" autoFocus onClick={close}><X /></button></header>
      <div className="shortcuts">
        {GROUPS.map((group) => (
          <section key={group}>
            <div className="label">{group}</div>
            {all.filter((command) => command.group === group).map((command) => (
              <div key={command.name} className="model-line"><span className="grow">{command.name}</span><Keys keys={command.keys!} /></div>
            ))}
          </section>
        ))}
      </div>
      <p className="hint">Esc leaves a text field, so that single letters work again.</p>
    </Modal>
  )
}

function Higgsfield() {
  return (
    <Modal label="Higgsfield">
      <header>Higgsfield<button className="icon" title="Close" autoFocus onClick={close}><X /></button></header>
      <HiggsfieldNow />
    </Modal>
  )
}

function Place({ place }: { place: ProgramPlace | undefined }) {
  if (!place) return <small>Looking…</small>
  if (place.path) return <small>{place.path}{place.chosen && ' · chosen by you'}</small>
  return place.chosen ? <small className="note">Nothing is at {place.chosen} any more.</small> : <small>Not found</small>
}

function InstalledPrograms() {
  const places = usePrograms()
  /** Why the last choice was not taken. */
  const [problem, setProblem] = useState<string | null>(null)
  useEffect(() => {
    findPrograms()
    // The user may just have installed one.
    window.addEventListener('focus', findPrograms)
    return () => window.removeEventListener('focus', findPrograms)
  }, [])
  return (
    <Modal label="Installed programs">
      <header>Installed programs<button className="icon" title="Close" autoFocus onClick={close}><X /></button></header>
      {PROGRAM_IDS.map((id) => (
        <div key={id} className="program" role="group" aria-label={PROGRAM_NAMES[id]}>
          <span className="grow">{PROGRAM_NAMES[id]}<Place place={places[id]} /></span>
          {places[id]?.chosen && <button className="secondary" onClick={() => void forgetProgram(id).then(setProblem)}>Find it for me</button>}
          <button className="secondary" onClick={() => void chooseProgram(id).then(setProblem)}>Choose…</button>
        </div>
      ))}
      {problem && <p className="hint note" role="alert">{problem}</p>}
      <p className="hint">HiggsFlow looks in the usual folders, then asks your shell. If a program is missing or the wrong one, choose it yourself.</p>
      <div className="answer"><button className="secondary" onClick={() => { setProblem(null); void lookAgain() }}>Look again</button></div>
    </Modal>
  )
}

const MEDIA_KINDS = KINDS.filter((kind): kind is MediaKind => kind !== 'text')

function ModelBrowser({ group }: { group: ModelGroup }) {
  const models = useModels()
  // Start with the kind the group already holds.
  const [kind, setKind] = useState<MediaKind | null>(() => models.find((model) => group.modelIds.includes(model.id))?.kind ?? null)
  const toggle = (id: string) =>
    changeGroup(group.id, ({ modelIds }) => ({
      modelIds: modelIds.includes(id) ? modelIds.filter((other) => other !== id) : [...modelIds, id],
    }))
  const sections = MEDIA_KINDS.filter((each) => !kind || each === kind).map((each) => ({
    title: KIND_LABEL[each],
    items: models.filter((model) => model.kind === each).map((model) => ({
      id: model.id,
      text: `${model.name} ${model.id}`,
      chosen: group.modelIds.includes(model.id),
      pick: () => toggle(model.id),
      content: <><KindIcon kind={model.kind} /><span className="grow">{model.name}<small>{model.id}</small></span></>,
    })),
  }))
  return (
    <Modal label={`Models in ${group.name}`}>
      <header>
        Models in “{group.name}”
        <button className="secondary" onClick={close}>Done</button>
      </header>
      <div className="tabs" role="group" aria-label="Kind">
        {[null, ...MEDIA_KINDS].map((each) => (
          <button key={each ?? 'all'} aria-pressed={kind === each} onMouseDown={(event) => event.preventDefault()} onClick={() => setKind(each)}>
            {each ? KIND_LABEL[each] : 'All'}
            <span className="count">{models.filter((model) => !each || model.kind === each).length}</span>
          </button>
        ))}
      </div>
      <SearchList key={kind} label="Search by name" sections={sections} empty="No models of this kind" />
    </Modal>
  )
}

/** What the user should know before a Project is deleted. */
export function BeforeDeleting({ id }: { id: string }) {
  const waiting = useCopy((copy) => copy.rows?.runs.some((run) => run.projectId === id && run.state === 'running'))
  const unclear = useCopy((copy) => (copy.rows ? unsettled(copy.rows.runs.filter((run) => run.projectId === id), copy.rows.jobs).flatMap(({ jobs }) => jobs).length : 0))
  return (
    <>
      <p className="hint">
        Its folder goes to the Trash of your Mac, with a project file inside. To bring the project back, import that file
        before you empty the Trash. Undo does not bring it back. What was said in its chat is not in the file and is deleted for good.
      </p>
      {waiting && <p className="hint note">Something is still being generated in it. Results that have not arrived will be lost, and their credits are used.</p>}
      {unclear > 0 && (
        <p className="hint note">
          It is not known whether Higgsfield made {unclear === 1 ? 'one more result' : `${unclear} more results`} in it, and {unclear === 1 ? 'it' : 'they'} may have cost
          credits. Once the project is deleted, HiggsFlow cannot look for {unclear === 1 ? 'it' : 'them'} any more.
        </p>
      )}
    </>
  )
}

export function DeleteProject({ id }: { id: string }) {
  const project = useProjects().find((each) => each.id === id)
  if (!project) return null
  const name = project.name || 'Untitled project'
  return (
    <Modal label="Delete project">
      <header>Delete “{name}”?</header>
      <BeforeDeleting id={id} />
      <div className="answer">
        <button className="secondary" autoFocus onClick={close}>Cancel</button>
        <button className="secondary danger" onClick={() => { close(); void deleteProject(id) }}><Trash2 />Delete project</button>
      </div>
    </Modal>
  )
}

/** The dialogs that need no Project, so they can also open while there is none. */
export function AppDialog() {
  const open = useView((state) => state.dialog?.type)
  const firstStart = useView((state) => state.firstStart)
  if (open === 'agents') return <ConnectAgent />
  if (open === 'higgsfield') return <Higgsfield />
  if (open === 'programs') return <InstalledPrograms />
  return !open && firstStart ? <FirstStart /> : null
}

export function OpenDialog() {
  const dialog = useView((state) => state.dialog)
  const groups = useModelGroups()
  if (dialog?.type === 'commands') return <CommandMenu />
  if (dialog?.type === 'shortcuts') return <Shortcuts />
  if (dialog?.type === 'blender') return <NoBlender resultId={dialog.resultId} />
  if (dialog?.type === 'delete') return <DeleteProject id={dialog.projectId} />
  if (dialog?.type === 'budget') return <BudgetDialog id={dialog.projectId} />
  if (dialog?.type === 'unclear') return <UnclearJobs runId={dialog.runId} />
  if (dialog?.type === 'work') return <WorkOnResult resultId={dialog.resultId} />
  if (dialog?.type === 'undo') return <UndoPart entry={dialog.entry} />
  if (dialog?.type === 'undoMessage') return <UndoMessageDialog message={dialog.message} />
  const group = dialog?.type === 'models' && groups.find((each) => each.id === dialog.group)
  return group ? <ModelBrowser group={group} /> : <AppDialog />
}
