import type { Approval } from './approvals'
import type { Budget } from './budget'
import type { HiggsfieldProblem } from './higgsfield'
import type { ResultAction, RunAction } from './resultRuns'
import type { BoardNode, Link, MediaKind, ModelGroup, ModelSummary, Param, Result, Rule, Voice } from './types'
import type { View3d } from './view3d'

/** An Agent that does an Action, by the name the user gave it, or that of the chat. */
export interface ActingAgent {
  kind: 'agent'
  name: string
  /** The message of the chat it does this for, and the conversation that is in. Missing for an Agent the user connected. */
  message?: string
  conversation?: string
}
/** Who did an Action. */
export type Actor = { kind: 'user' } | ActingAgent

/** Whether both are the user, or the same Agent, for whatever message of the chat. */
export const isSameActor = (one: Actor, other: Actor): boolean =>
  one.kind === 'agent' && other.kind === 'agent' ? one.name === other.name : one.kind === other.kind

/**
 * How far a Job is. `waiting`: not sent. `uploading`: not sent either, but Higgsfield is being given files that it needs. `sending`:
 * Higgsfield is being asked and may have taken it. `accepted`: it was taken, and its Result is awaited. The others are ends:
 * `arrived`, `failed`: there will be no Result, `unclear`: nobody knows whether Higgsfield took it, and `unrecognised`: it was
 * unclear, and the user recognised none of what Higgsfield has. Higgsfield may have taken that one all the same, so it is not
 * `failed`. No Job that Higgsfield may have taken is ever sent again.
 */
export type JobState = 'waiting' | 'uploading' | 'sending' | 'accepted' | 'arrived' | 'failed' | 'unclear' | 'unrecognised'

/** The Result another one was made out of, such as the video of a saved frame. It may be gone. */
export interface CameFrom {
  resultId: string
  /** In a video: when the frame begins, in seconds. */
  moment?: number
  /** Of a 3D model: from where it was seen. */
  view?: View3d
  /** Which Action made it, if a Run did. */
  action?: ResultAction
}

/** Every row has an `id`, and a `position` that keeps the order in which the user sees them or put them there. */
interface Row {
  id: string
  position: number
}
interface InProject extends Row {
  projectId: string
}

/**
 * What the database holds, by table. The window's copy has the same shape; `boardOf` makes a Board of it.
 * A row with a `projectId` belongs to that Project, and so does the Activity entry of a change to it.
 */
export interface Rows {
  projects: Row & {
    name: string
    budget: Budget | null
  }
  nodes: InProject & Omit<BoardNode, 'attached'>
  links: InProject & Link
  /** Assets put straight into a Port, without a Link. */
  attachedAssets: InProject & { nodeId: string; port: string; resultId: string }
  runs: InProject & {
    nodeId: string
    /** `interrupted`: the app quit or crashed before all its Results arrived. `failed`: some did not arrive. */
    state: 'running' | 'done' | 'failed' | 'interrupted'
    /** Whether it only pretended, as every Run did before Higgsfield generated. It has no Credits that count. */
    practice: boolean
    /** What it makes, and what the Node was called when Generate was pressed. */
    kind: MediaKind
    name: string
    prompt: string
    modelId: string
    modelName: string
    /** Every parameter value that was sent, the Model's defaults included. */
    settings: Record<string, unknown>
    /** For each of its Results. */
    credits: number
    madeFrom: string
    /** How many Results were asked for. */
    count: number
    startedAt: number
    /** What started it. */
    action: RunAction
    /** The Budget it was taken from. `null` for one the user started or approved. */
    budgetId: string | null
    /** The Result it upscales or removes the background of. `null` for a Run of its Node, which makes what the Node asks for. */
    resultId: string | null
  }
  /** One for each Result a Run asked for. Runs from before there were Jobs have none. */
  jobs: InProject & {
    runId: string
    state: JobState
    /** When it began to be sent. `null` for one that never was, which takes no Credits. */
    sentAt: number | null
    /** Higgsfield's id for it, once it was accepted. */
    higgsfieldId: string | null
    /** Why there is no Result, as a sentence for the user, if that is known. */
    reason: string | null
  }
  /** `nodeId` is empty for a picture put straight into a Port, and may name a Node that was deleted. */
  results: InProject & Result & {
    /** `null` when it was not generated in this Project. */
    runId: string | null
    /** The Job that brought it. A copy of the Result has the same. */
    jobId: string | null
    cameFrom: CameFrom | null
    modelId: string | null
    settings: Record<string, unknown> | null
  }
  /** Not part of the Activity. */
  models: Row & ModelSummary & {
    /** Whether it was in Higgsfield's list when that was last read. The others are only known because they were used. */
    listed: boolean
    /** `null` until its description was read. */
    params: Param[] | null
    rules: Rule[] | null
  }
  /** Not part of the Activity. */
  voices: Row & Voice & {
    /** The address of an example to listen to, if Higgsfield has one. */
    example: string | null
    /** Whether it was in Higgsfield's list when that was last read. The others are only known because they were there before. */
    listed: boolean
    /** When it was last chosen or generated with, in any Project. Undo does not change it. */
    usedAt: number | null
  }
  modelGroups: Row & ModelGroup
}
export type Table = keyof Rows

/** The files of one Result that are not in the folder of its Project, given by where they should be there. Never empty. */
export interface MissingFiles {
  resultId: string
  files: string[]
}

/** A row that was written, or `null` in place of one that was deleted. */
export type WrittenRow = { [T in Table]: { table: T; id: string; row: Rows[T] | null } }[Table]

/** An entry of the Activity that can be undone or redone next. */
export interface Step {
  id: number
  /** Completes "Undo: " and "Redo: ", such as "delete Anna". */
  summary: string
}

/** What undo and redo would do next in one Project, or for `null` in the Model groups. */
export interface Steps {
  projectId: string | null
  undo: Step | null
  /** `undoneAt` is the revision that undid it. */
  redo: (Step & { undoneAt: number }) | null
}

/** By Project, and `''` for the Model groups. Where nothing can be undone or redone, there is no entry. */
export type AllSteps = Readonly<Record<string, Steps>>

export const stepsOf = (all: AllSteps, projectId: string | null): Steps => all[projectId ?? ''] ?? { projectId, undo: null, redo: null }

export function withSteps(all: AllSteps, steps: Steps): AllSteps {
  const { [steps.projectId ?? '']: _, ...others } = all
  return steps.undo || steps.redo ? { ...others, [steps.projectId ?? '']: steps } : others
}

/** What one accepted Action, or several sent as one, did. Also what undo and redo did. */
export interface Change {
  /** One higher than that of the change before it. */
  revision: number
  /** `null` when nobody did it, such as reading the Models. */
  actor: Actor | null
  written: WrittenRow[]
  /**
   * The Nodes it was about: those that were written, or else those whose Ports, Results or Runs were. One of them may have been
   * deleted before.
   */
  nodeIds: string[]
  /** Missing when it changed nothing about what can be undone. */
  steps?: Steps
}

/** The Project that was changed, or `null` for the Model groups. `undefined` if it was neither, as when the Models were read. */
export function changedProject({ written, steps }: Change): string | null | undefined {
  // A row that was deleted does not say where it was, but that can be undone.
  if (steps) return steps.projectId
  for (const { table, id, row } of written) {
    if (table === 'projects') return id
    if (table === 'modelGroups') return null
    if (row && 'projectId' in row) return row.projectId
  }
  return undefined
}

/** Each time an entry of the Activity was undone or redone. */
export interface Turn {
  what: 'undone' | 'redone'
  actor: Actor
  at: number
  /** The entry that undid it, if that was a part the user chose, or whose own undoing brought it back. */
  part?: number
}

/**
 * What the user wants to undo although other things were done since: these entries of the Activity, everything that whoever made
 * the entry `from` did in its Project from that one on, or everything an Agent did for a `message` of the chat, wherever that was.
 */
export type Part = { entries: number[] } | { from: number } | { message: string }

export type PartEntry = Pick<ShownEntry, 'id' | 'projectId' | 'at' | 'actor' | 'summary'>

/** What undoing a part would do as things stand now. */
export interface PartToUndo {
  /** Newest first. */
  undone: PartEntry[]
  /** Those that cannot be undone, newest first, because something was built on them. `why` has at least one sentence for the user. */
  stays: (PartEntry & { why: string[] })[]
  /** Give it back to undo just this. As soon as anything else would happen, it is a different one. */
  seen: string
}

export type PartAnswer = { ok: true; part: PartToUndo } | { ok: false; reason: string }
/** What became of undoing a part. With a `part`, nothing was undone, because it is no longer what the user saw but this. */
export type PartOutcome = Extract<Outcome, { ok: true }> | { ok: false; reason: string; part?: PartToUndo }

/** How many entries the user gets at once. */
export const ACTIVITY_PAGE = 50

/** An entry of the Activity as it is shown to the user: without the rows, but with the Nodes that they were about. */
export interface ShownEntry {
  id: number
  /** `null` for a change to Model groups. */
  projectId: string | null
  at: number
  actor: Actor
  /** Says what was done, such as "delete Anna". */
  summary: string
  /** `replaced` was undone, and cannot be redone by itself: something else was done after that, or it was undone as a part. */
  state: 'done' | 'undone' | 'replaced'
  /** Oldest first. */
  turns: Turn[]
  /** As in `Change`, and as things stand now: for one that was undone, those that are different without it. */
  nodeIds: string[]
  /** Whether it is of a kind that undo can take back, and was not undone. Something may still have been built on it. */
  undoable: boolean
}

export interface Snapshot {
  revision: number
  /** The Project the user worked on last. `null` if there is none, or it was deleted. */
  lastProjectId: string | null
  rows: { [T in Table]: Rows[T][] }
  steps: AllSteps
  startedBy: StartedBy
}

/** The name of the Agent that started a Run, by the id of the Run, for those that go on. */
export type StartedBy = Readonly<Record<string, string>>

/** The Project shown for this id: that one, or the first when it is gone or none was opened yet. */
export const shownProject = (rows: Snapshot['rows'], id: string | null): Rows['projects'] | undefined =>
  rows.projects.find((each) => each.id === id) ?? rows.projects[0]

/**
 * What became of an Action, or of several sent as one: then `result` is the list of theirs. `entry` is the id of the entry of
 * the Activity it made or was added to, if any.
 * A refusal or a failure to save changes nothing, and `reason` is a sentence for the user. `reasons` has them one by one
 * when there are several. `problem` says how things stand with Higgsfield, if that is the reason. `refusedAt` says which of
 * several Actions it was, counted from 0, unless it was about all of them.
 * `toAgents` is only there for the user: an Agent gets it as its `reason`, because it may not know all of that one.
 * `approval` is there when nothing was wrong, but an Agent asked for what the user has to decide about.
 * `others` are the changes in other Projects, which came right after `change`, of an undo or redo that reached several.
 */
export type Outcome =
  | { ok: true; change: Change; others?: Change[]; result?: unknown; entry?: number }
  | { ok: false; reason: string; reasons?: string[]; problem?: HiggsfieldProblem['kind']; toAgents?: string; refusedAt?: number; approval?: Approval }

/**
 * The `result` of undo and redo: the Nodes on the Boards that are different now. `staysIn` names the Projects, or with `null` the
 * Model groups, that the step had reached too, but where it stays as it was, because something else was done there since.
 */
export interface Turned {
  nodeIds: string[]
  staysIn?: (string | null)[]
}

/** What undo can take back of what was just done. `null` if that cannot be undone, or if nothing was changed. */
export function madeStep({ change, entry }: Extract<Outcome, { ok: true }>): Step | null {
  const next = change.steps?.undo
  return next && next.id === entry ? next : null
}

/** The snapshot after the change, or `null` if a change before it was missed and a new snapshot is needed. */
export function applyChange(snapshot: Snapshot, change: Change): Snapshot | null {
  if (change.revision <= snapshot.revision) return snapshot
  if (change.revision !== snapshot.revision + 1) return null
  const rows = { ...snapshot.rows }
  for (const table of new Set(change.written.map((written) => written.table))) writeRows(rows, table, change.written)
  let { lastProjectId } = snapshot
  let steps = change.steps ? withSteps(snapshot.steps, change.steps) : snapshot.steps
  for (const { table, id, row } of change.written) {
    if (table !== 'projects' || row) continue
    steps = withSteps(steps, { projectId: id, undo: null, redo: null })
    if (lastProjectId === id) lastProjectId = null
  }
  return { ...snapshot, revision: change.revision, lastProjectId, rows, steps, startedBy: withRuns(snapshot.startedBy, change) }
}

function withRuns(before: StartedBy, { actor, written }: Change): StartedBy {
  const runs = written.filter(({ table }) => table === 'runs') as Extract<WrittenRow, { table: 'runs' }>[]
  if (!runs.length) return before
  const goesOn = new Map(runs.map(({ id, row }) => [id, row?.state === 'running']))
  return {
    ...Object.fromEntries(Object.entries(before).filter(([id]) => goesOn.get(id) !== false)),
    ...(actor?.kind === 'agent' && Object.fromEntries(runs.flatMap(({ id }) => (goesOn.get(id) ? [[id, actor.name]] : [])))),
  }
}

/** All rows of a table at once, because an import writes thousands. */
function writeRows<T extends Table>(rows: Snapshot['rows'], table: T, all: WrittenRow[]): void {
  const written = new Map(all.flatMap((each) => (each.table === table ? [[each.id, each.row as Rows[T] | null] as const] : [])))
  const others: Rows[T][] = rows[table].filter((each) => !written.has(each.id))
  const added = [...written.values()].filter((row) => row !== null)
  rows[table] = (added.length ? [...others, ...added].sort(inOrder) : others) as Snapshot['rows'][T]
}

/** The same order as the core reads them in. */
const inOrder = (a: Rows[Table], b: Rows[Table]) => a.position - b.position || (a.id < b.id ? -1 : 1)
