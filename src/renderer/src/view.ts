import { create } from 'zustand'
import type { Rows, ShownEntry } from '../../shared/changes'

/**
 * `group` is the Model group whose Models are being chosen, `projectId` the Project the user is asked about or whose Budget is shown,
 * `resultId` what to open in Blender once it is found, `entry` what was done that the user wants undone, `message` the one of the
 * chat from which all is to be undone, `runId` the Run with unclear Jobs. With `work` the user upscales a Result or removes its background.
 */
export type Dialog =
  | { type: 'commands' } | { type: 'shortcuts' } | { type: 'agents' } | { type: 'higgsfield' } | { type: 'programs' } | { type: 'updates' }
  | { type: 'blender'; resultId: string } | { type: 'undo'; entry: ShownEntry } | { type: 'undoMessage'; message: string }
  | { type: 'budget'; projectId: string } | { type: 'unclear'; runId: string } | { type: 'work'; resultId: string }
  | { type: 'models'; group: string } | { type: 'delete'; projectId: string } | null
export type Panel = 'assets' | 'trash' | 'models' | 'activity' | 'chat' | null

/** What is only about looking. Nothing here is saved or known to the core. */
interface View {
  /** The open Project. While `null`, or when it is gone, that is the first one. */
  projectId: string | null
  panel: Panel
  /** The Result shown large. */
  viewing: string | null
  dialog: Dialog
  /** A new user is being led through what HiggsFlow needs. A dialog that is opened meanwhile lies over it. */
  firstStart: boolean
  /** The Node whose Model list is open. */
  choosingModel: string | null
  /** The Node whose list of voices is open. */
  choosingVoice: string | null
  /** The Node the Board should select and show next; `edit` also puts the cursor in its text. */
  added: { id: string; edit: boolean } | null
  /** Nodes changed by undo, redo or an entry of the Activity, which the Board should select and show next. */
  changed: string[] | null
  /** The Result being dragged, so that Nodes can show whether they take it. */
  dragging: Rows['results'] | null
  /** Projects that are being deleted. Nothing can be changed in them meanwhile. */
  deleting: string[]
  /** What is being done that may take long, for the user to read. */
  working: string[]
  /** What the user waited for and is ready now. It goes by itself. */
  ready: string | null
  /** Why the last Action was not done, unless a Node shows it. */
  notice: string | null
  /** Why the last Action on a Node was not done, by Node. */
  problems: Record<string, string[]>
}

export const useView = create<View>(() => ({
  projectId: null, panel: null, viewing: null, dialog: null, firstStart: false, choosingModel: null, choosingVoice: null, added: null, changed: null, dragging: null, deleting: [], working: [], ready: null, notice: null, problems: {},
}))
