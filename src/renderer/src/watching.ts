import { create } from 'zustand'
import { changedProject, type Change } from '../../shared/changes'
import { openProject } from './actions/projects'
import { useApprovals } from './approvals'
import { findProject, useCopy } from './copy'
import { useView } from './view'

/** How long a Node carries the name of the Agent that changed it. */
const MARK_MS = 5000
/** How long an Agent counts as at work after the last thing it asked for, because it thinks in between. */
const AT_WORK_MS = 60_000

/** An Agent at work, and the Project it changed last. `null` while it has only been reading. */
export interface AtWork {
  name: string
  projectId: string | null
}

/** What the window shows of Agents while they work. None of it is saved. */
interface Watching {
  /** In the order in which they began. */
  atWork: AtWork[]
  /** The name of the Agent that changed a Node a moment ago, by Node. */
  changed: Record<string, string>
  /** The Agent whose changes the view goes to. */
  following: string | null
  /** Nodes it just changed, which the Board should bring into view. */
  goTo: string[] | null
}
export const useWatching = create<Watching>(() => ({ atWork: [], changed: {}, following: null, goTo: null }))

/** Shows from now on what Agents do. */
export function watchAgents(): void {
  window.higgsflow.onAgentAtWork(isAtWork)
  window.higgsflow.onChange(sawChange)
}

const leaving = new Map<string, ReturnType<typeof setTimeout>>()

function isAtWork(name: string): void {
  clearTimeout(leaving.get(name))
  leaving.set(name, setTimeout(() => {
    leaving.delete(name)
    useWatching.setState(({ atWork }) => ({ atWork: atWork.filter((agent) => agent.name !== name) }))
  }, AT_WORK_MS))
  useWatching.setState(({ atWork }) => (atWork.some((agent) => agent.name === name) ? {} : { atWork: [...atWork, { name, projectId: null }] }))
}

/** Takes an Agent away from those at work, because the user stopped it or removed its access. */
export function endWork(name: string): void {
  clearTimeout(leaving.get(name))
  leaving.delete(name)
  useWatching.setState(({ atWork }) => ({ atWork: atWork.filter((agent) => agent.name !== name) }))
  if (useWatching.getState().following === name) stopFollowing()
}

/** Whether a Result arrived, or will not. The Agent that asked for it may be somewhere else by now. */
const isArrival = ({ written }: Change) =>
  written.some(({ table, row }) => table === 'jobs' && row?.state !== 'waiting') && !written.some(({ table }) => table === 'projects')

function sawChange(change: Change): void {
  if (change.actor?.kind !== 'agent') return
  const { actor: { name }, nodeIds } = change
  const projectId = changedProject(change)
  if (projectId && !isArrival(change)) {
    useWatching.setState(({ atWork }) => ({ atWork: atWork.map((agent) => (agent.name === name ? { name, projectId } : agent)) }))
  }
  if (!nodeIds.length) return

  const marks = Object.fromEntries(nodeIds.map((id) => [id, name]))
  marked.push(marks)
  showMarks()
  setTimeout(() => {
    marked = marked.filter((each) => each !== marks)
    showMarks()
  }, MARK_MS)

  const project = findProject()
  if (useWatching.getState().following !== name || project?.id !== projectId) return
  const there = nodeIds.filter((id) => project!.nodes.some((node) => node.id === id))
  if (there.length) useWatching.setState({ goTo: there })
}

/** The marks of the last seconds, oldest first: the Agent that came last is shown. */
let marked: Record<string, string>[] = []
const showMarks = () => useWatching.setState({ changed: Object.assign({}, ...marked) as Record<string, string> })

/** The name of an Agent on a Node, and why it is there. */
export interface Mark {
  agent: string
  why: 'asking' | 'generating' | 'changed'
}

/**
 * Which Agent to name on a Node: the one that asks the user whether it may generate there, or else the one whose Run goes on there,
 * or else the one that changed it a moment ago.
 */
export function useMark(nodeId: string): Mark | null {
  const asking = useApprovals(({ approvals }) => approvals.find(({ runs }) => runs.some((run) => run.nodeId === nodeId))?.agent)
  const generating = useCopy(({ rows, startedBy }) => {
    const run = Object.keys(startedBy).find((id) => rows?.runs.find((each) => each.id === id)?.nodeId === nodeId)
    return run === undefined ? null : startedBy[run]!
  })
  const changed = useWatching((watching) => watching.changed[nodeId])
  if (asking !== undefined) return { agent: asking, why: 'asking' }
  if (generating !== null) return { agent: generating, why: 'generating' }
  return changed === undefined ? null : { agent: changed, why: 'changed' }
}

/** Lets the view go to what this Agent changes, until the user moves the Board. */
export const followAgent = (name: string): void => useWatching.setState({ following: name })
export function stopFollowing(): void {
  if (useWatching.getState().following !== null) useWatching.setState({ following: null, goTo: null })
}

/** Selects Nodes and brings them into view, because the user wants to see them. */
export const showNodes = (ids: string[]): void => useView.setState({ changed: ids })

/** Shows these Nodes in their Project, wherever the user is. Those that are not there are left out. */
export function leadToNodes(projectId: string, ids: string[]): void {
  if (!useCopy.getState().rows?.projects.some(({ id }) => id === projectId)) return
  if (findProject()?.id !== projectId) openProject(projectId)
  useView.setState({ viewing: null, dialog: null })
  const there = findProject()!.nodes.map(({ id }) => id)
  const shown = ids.filter((id) => there.includes(id))
  if (shown.length) showNodes(shown)
}
