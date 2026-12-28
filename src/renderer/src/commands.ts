import type { ReactFlowInstance } from '@xyflow/react'
import { opensInBlender } from '../../shared/media'
import { hasOwnVoices, takesVoice } from '../../shared/params'
import { KINDS, type BoardNode, type Kind } from '../../shared/types'
import { generate } from './actions/generate'
import { addLinkedNode } from './actions/links'
import { addNode, duplicateNode, removeNodes } from './actions/nodes'
import { askToDelete } from './actions/deleteProject'
import { exportProject, importProject } from './actions/projectFiles'
import { addProject, showBudget } from './actions/projects'
import { setStatus } from './actions/results'
import { nextSteps, takeStep } from './actions/undo'
import { letAgentContinue, stopAgent, useAgents } from './agents'
import { openInBlender } from './blender'
import { newConversation, showConversations, toggleChat } from './chat'
import { canBeWorkedOn, workOn } from './components/WorkOnResult'
import { currentProject, findModel } from './copy'
import { showInFinder } from './files'
import { showUpdates } from './updates'
import { useView, type Panel } from './view'
import { stopFollowing } from './watching'

export interface Command {
  name: string
  group: 'Add a node' | 'Selected node' | 'Changes' | 'Large view' | 'Go to'
  /** As `pressed` in keys.ts writes them; two presses are separated by a space. */
  keys?: string
  /** Also works while the user is typing in a field. */
  whileTyping?: boolean
  /** Also works while a list of values, such as a format, has the focus. There is no typing to undo in it. */
  whileChoosing?: boolean
  /** Handled elsewhere, listed so that it can be found. */
  elsewhere?: boolean
  /** Missing when the command makes no sense now. */
  run?: () => void
}

export const KIND_KEY: Record<Kind, string> = { text: 't', image: 'i', video: 'v', audio: 'a', '3d': '3' }
const KIND_NAME: Record<Kind, string> = { text: 'text', image: 'image', video: 'video', audio: 'audio', '3d': '3D' }

/** What the keys do while a Result is shown large, besides K and X. */
const LARGE_VIEW = [
  ['Play or pause', 'space'], ['Back one second', 'arrowleft'], ['On one second', 'arrowright'], ['Previous frame', ','], ['Next frame', '.'],
  ['First frame', 'home'], ['Last frame', 'end'], ['Loop', 'l'], ['Sound', 'm'],
  ['Save the frame', 's'], ['Save the last frame', 'shift+s'], ['Previous variant', 'arrowup'], ['Next variant', 'arrowdown'],
  ['Turn a 3D model to its right', 'arrowleft'], ['Turn a 3D model to its left', 'arrowright'], ['Zoom in', '+'], ['Zoom out', '-'],
  ['Whole 3D model', 'home'], ['Colours of a 3D model', 'c'], ['Save the view of a 3D model', 's'],
] as const

/** Where the mouse is on the Board, in window coordinates. */
export const pointer: { current: { x: number; y: number } | null } = { current: null }

/** Shows the whole Board, leaving room for the bar at the bottom. */
export const WHOLE_BOARD = { padding: { x: '40px', top: '32px', bottom: '88px' }, maxZoom: 1 } as const

const GAP = 60
const NODE = { width: 290, height: 300 } // a guess, until the Node is drawn

/** Next to a Node, below whatever is there already. */
function besides(flow: ReactFlowInstance, node: BoardNode): { x: number; y: number } {
  const taken = flow.getNodes().map(({ position, measured }) => ({
    ...position,
    right: position.x + (measured?.width ?? NODE.width),
    bottom: position.y + (measured?.height ?? NODE.height),
  }))
  const place = { x: node.x + NODE.width + GAP, y: node.y }
  for (;;) {
    const hit = taken.find(
      (box) => box.x < place.x + NODE.width && box.right > place.x && box.y < place.y + NODE.height && box.bottom > place.y,
    )
    if (!hit) return place
    place.y = hit.bottom + GAP / 2
  }
}

/** Adds a Node at the mouse, or in the middle of the Board when the mouse is elsewhere. */
export function addAtPointer(flow: ReactFlowInstance, kind: Kind, at = pointer.current): void {
  const area = document.querySelector('.board')!.getBoundingClientRect()
  // A little apart, so that several added in a row do not hide each other.
  const step = (currentProject().nodes.length % 6) * 28
  void addNode(kind, flow.screenToFlowPosition(at ?? { x: area.x + area.width / 2 - 140 + step, y: area.y + area.height / 3 - 80 + step }))
}

/** The Node being typed in, else the only one selected. */
function currentNode(flow: ReactFlowInstance): BoardNode | undefined {
  const typedIn = document.activeElement?.closest<HTMLElement>('.react-flow__node')?.dataset.id
  const selected = flow.getNodes().filter((node) => node.selected)
  const id = typedIn ?? (selected.length === 1 ? selected[0]!.id : undefined)
  return currentProject().nodes.find((node) => node.id === id)
}

export function commands(flow: ReactFlowInstance): Command[] {
  const state = useView.getState()
  const node = currentNode(flow)
  const media = node && node.kind !== 'text' ? node : undefined
  const model = findModel(media?.modelId ?? null)
  const undecided = currentProject().results.findLast((result) => result.nodeId === node?.id && result.status === 'new')
  const field = node && document.querySelector<HTMLElement>(`.react-flow__node[data-id="${node.id}"] textarea`)
  const selected = flow.getNodes().flatMap((each) => (each.selected ? each.id : []))
  const steps = nextSteps()
  const toggle = (panel: Panel) => () => useView.setState({ panel: state.panel === panel ? null : panel })
  return [
    ...KINDS.map((kind): Command => ({
      name: `Add ${KIND_NAME[kind]}`, group: 'Add a node', keys: KIND_KEY[kind], run: () => addAtPointer(flow, kind),
    })),
    ...KINDS.map((kind): Command => ({
      name: `Add ${KIND_NAME[kind]} linked from the selected node`,
      group: 'Add a node',
      // Shift+3 types a different character on every layout, so 3D has no shortcut here.
      ...(kind !== '3d' && { keys: `shift+${KIND_KEY[kind]}` }),
      // Only a text can be passed to a Text node.
      ...(node && (kind !== 'text' || node.kind === 'text') && {
        run: () => void addLinkedNode(kind, besides(flow, node), node.id),
      }),
    })),
    { name: 'Edit text', group: 'Selected node', keys: 'enter', ...(field && { run: () => field.focus() }) },
    {
      name: 'Generate', group: 'Selected node', keys: 'mod+enter', whileTyping: true,
      ...(media && { run: () => void generate(media.id) }),
    },
    {
      name: 'Choose model', group: 'Selected node', keys: 'm',
      ...(media && { run: () => useView.setState({ choosingModel: media.id }) }),
    },
    {
      name: 'Choose voice', group: 'Selected node',
      ...(media && model && (takesVoice(model) || hasOwnVoices(model)) && { run: () => useView.setState({ choosingVoice: media.id }) }),
    },
    {
      name: 'Keep the outlined result', group: 'Selected node', keys: 'k',
      ...(undecided && { run: () => void setStatus(undecided.id, 'kept') }),
    },
    {
      name: 'Trash the outlined result', group: 'Selected node', keys: 'x',
      ...(undecided && { run: () => void setStatus(undecided.id, 'trashed') }),
    },
    {
      name: 'Show the outlined result in Finder', group: 'Selected node',
      ...(undecided?.file && { run: () => void showInFinder({ resultId: undecided.id }) }),
    },
    {
      name: 'Open the outlined result in Blender', group: 'Selected node',
      ...(undecided && opensInBlender(undecided) && { run: () => void openInBlender(undecided.id) }),
    },
    {
      name: 'Upscale the outlined result or remove its background', group: 'Selected node',
      ...(undecided && canBeWorkedOn(undecided) && { run: () => workOn(undecided) }),
    },
    { name: 'Duplicate', group: 'Selected node', keys: 'mod+d', ...(node && { run: () => void duplicateNode(node.id) }) },
    {
      name: 'Delete', group: 'Selected node', keys: 'backspace', elsewhere: true,
      ...(selected.length > 0 && { run: () => void removeNodes(selected) }),
    },
    {
      name: steps.undo ? `Undo: ${steps.undo.summary}` : 'Undo', group: 'Changes', keys: 'mod+z', whileChoosing: true,
      ...(steps.undo && { run: () => void takeStep('undo') }),
    },
    {
      name: steps.redo ? `Redo: ${steps.redo.summary}` : 'Redo', group: 'Changes', keys: 'mod+shift+z', whileChoosing: true,
      ...(steps.redo && { run: () => void takeStep('redo') }),
    },
    ...LARGE_VIEW.map(([name, keys]): Command => ({ name, group: 'Large view', keys, elsewhere: true })),
    { name: 'Command menu', group: 'Go to', keys: 'mod+k', whileTyping: true, run: () => useView.setState({ dialog: { type: 'commands' } }) },
    { name: 'Whole board', group: 'Go to', keys: 'f', run: () => { stopFollowing(); void flow.fitView({ ...WHOLE_BOARD, duration: 200 }) } },
    { name: 'Assets', group: 'Go to', keys: 'g a', run: toggle('assets') },
    { name: 'Trash', group: 'Go to', keys: 'g t', run: toggle('trash') },
    { name: 'Model groups', group: 'Go to', keys: 'g m', run: toggle('models') },
    { name: 'Activity', group: 'Go to', keys: 'g y', run: toggle('activity') },
    { name: 'Chat', group: 'Go to', keys: 'g c', run: toggleChat },
    { name: 'New conversation', group: 'Go to', keys: 'g n', run: () => newConversation(currentProject().id) },
    { name: 'Earlier conversations', group: 'Go to', run: showConversations },
    ...(useAgents.getState().access?.agents ?? []).map(({ name, stopped }): Command => (stopped
      ? { name: `Let ${name} continue`, group: 'Go to', run: () => void letAgentContinue(name) }
      : { name: `Stop ${name}`, group: 'Go to', run: () => void stopAgent(name) })),
    { name: 'Connect an agent', group: 'Go to', run: () => useView.setState({ dialog: { type: 'agents' } }) },
    { name: 'Budget for agents', group: 'Go to', run: () => showBudget(currentProject().id) },
    { name: 'New project', group: 'Go to', run: () => void addProject() },
    { name: 'Export project', group: 'Go to', run: () => void exportProject() },
    { name: 'Import project', group: 'Go to', run: () => void importProject() },
    { name: 'Delete project', group: 'Go to', run: () => askToDelete(currentProject().id) },
    { name: 'Show project in Finder', group: 'Go to', run: () => void showInFinder({ projectId: currentProject().id }) },
    { name: 'Set up Higgsfield: CLI, signing in, workspace', group: 'Go to', run: () => useView.setState({ dialog: { type: 'higgsfield' } }) },
    { name: 'Installed programs', group: 'Go to', run: () => useView.setState({ dialog: { type: 'programs' } }) },
    { name: 'Version and updates of HiggsFlow', group: 'Go to', run: showUpdates },
    { name: 'Show error notes in Finder', group: 'Go to', run: () => void window.higgsflow.showErrorNotes() },
    { name: 'Keyboard shortcuts', group: 'Go to', keys: '?', run: () => useView.setState({ dialog: { type: 'shortcuts' } }) },
  ]
}
