import { z } from 'zod'
import type { Actor, Rows } from '../../shared/changes'
import type { Measured } from '../../shared/resultRuns'
import type { KnownModels } from '../models'
import type { PlannedRuns } from '../prices'
import type { Transaction } from '@electric-sql/pglite'
import type { Files, Placed, Staged } from '../files'
import type { Pictures } from '../pictures'
import { Refusal } from '../refusal'
import type { RowStore } from '../rows'

export interface Context<Input, Found = unknown> {
  input: Input
  /** The only way to read and write. Everything written is saved, recorded and sent to the window together. */
  rows: RowStore
  models: KnownModels
  /** What `stage` gave. */
  staged: Staged[]
  found: Found
  /**
   * Gives a staged file its name in the Project's folder, made from this name. Returns what to save in the Result.
   * It is taken back if the Action is refused later.
   */
  place(staged: Staged, projectId: string, named: Pick<Rows['results'], 'kind' | 'name'>): Promise<Placed>
  /** Makes a staged folder the one of a new Project. It is taken back in the same way. */
  placeFolder(staged: Staged, projectId: string): Promise<void>
  /** The files of a Result that are no longer where they should be. */
  missing(result: Rows['results']): Promise<string[]>
  /** How large a picture or video is, as its file says. `null` if it does not say. */
  measure(result: Rows['results']): Promise<Measured | null>
  /** What Runs are for and take. The only way to a price, which has to be asked for outside the transaction. */
  runs: PlannedRuns
  /**
   * An id for what the Action makes. It gets the same ones each time it is tried again, also after the user approved: a Run
   * that is started together with it may be made from that.
   */
  newId(): string
  now: number
}

/** What `stage` may use. */
export interface Staging {
  files: Files
  pictures: Pictures
  /** Reads the data as it is now. Other Actions wait for it, so do nothing slow inside. */
  read<T>(work: (rows: RowStore, sql: Transaction) => Promise<T>): Promise<T>
  /** Saves what is not part of a Project: it is not in the Activity and the window does not hear of it. Otherwise like `read`. */
  write<T>(work: (rows: RowStore, sql: Transaction) => Promise<T>): Promise<T>
  /** Who asked for the Action. */
  actor: Actor
  /** Moves a file or folder to the system Trash. */
  moveToTrash(path: string): Promise<void>
  /** In bytes, on the disk of this folder. */
  freeSpaceAt(folder: string): Promise<number>
  /** The Projects that are deleted except for the last step, each with why nothing in it can be changed. */
  halfDeleted: Map<string, string>
  /** Tells what takes long to stop, because the app quits or the user stops the Agent. */
  signal: AbortSignal
}

export interface Ready<Found = unknown> {
  staged: Staged[]
  /** What `run` needs to know of it. */
  found?: Found
  /** Takes back what `stage` did if the Action is not done after all. May give a sentence to say instead of the usual one. */
  cancel?(): Promise<string | undefined>
  /** Whether `stage` did already what counts, and it stays. Then it is too late to stop the Agent before it. */
  isDone?: true
}

/** Thrown in `run` when what `stage` got ready is out of date. Both are then tried again; the message is for giving up. */
export class StageAgain extends Refusal {}

export interface Done {
  /** What undo would name: "delete Anna" makes "Undo: delete Anna". */
  summary: string
  /** What the caller needs to go on, such as the id of what was created. */
  result?: unknown
  /**
   * What was changed, when changing it again within a short time is the same change to the user, as when typing: for example
   * the name of one Node. Such changes are undone together.
   */
  field?: string
}

export interface Action<Name extends string = string, Input extends z.ZodType = z.ZodType, Found = unknown> {
  /** Also the name of the tool Agents get, so only lower case letters and underscores. */
  name: Name
  /** Tells an Agent what the Action does. */
  description: string
  /** An object that refuses unknown fields. Its messages are sentences for the user, its descriptions are for Agents. */
  input: Input
  /**
   * `false` for an Action that undo passes over, with everything sent together with it, because it creates, imports, exports or
   * deletes a Project, or sets its Budget. `'stays'` for one that spends Credits: undo leaves what it did, and takes back only what was sent
   * together with it. All others are undone from the rows they wrote.
   */
  undoable?: false | 'stays'
  /**
   * Whether only the user may do it, such as deciding what Agents may do. It is then no tool. All other Actions are, without
   * anything else to do for it.
   */
  userOnly?: true
  /**
   * What an Agent cannot do by itself: spend Credits, or delete a Project. The user is asked, and it is done once they approve. A
   * deletion gets nothing ready before that. A Run waits also without this, which then only fails a test.
   */
  needsApproval?: 'credits' | 'deletion'
  /**
   * Whether it reads or writes a file that its input names by a path. The Agent in the chat is refused it: that one can use HiggsFlow
   * and nothing else on the Mac, and what it reads goes to those who run its Model.
   */
  usesFiles?: true
  /**
   * Gets files ready that the Action adds. This may take long: it happens before the transaction, and other Actions go first.
   * What is not placed is removed.
   */
  stage?(input: z.output<Input>, staging: Staging): Promise<Ready<Found>>
  /** Whether it is refused together with others, because it does something outside the database that cannot be taken back. */
  alone?: true
  /** Runs inside a transaction. Throw a `Refusal` to change nothing and tell the user why. */
  run(context: Context<z.output<Input>, Found>): Promise<Done>
}

/** Only infers the types. */
export const defineAction = <const Name extends string, Input extends z.ZodType, Found>(action: Action<Name, Input, Found>): Action<Name, Input, Found> => action

/** Said to an Agent. */
export const ONLY_THE_USER = 'Only the user can do this. Ask them to do it in HiggsFlow.'

/** Refuses an Agent what only the user may do, and that of the chat what it would reach files with. */
export function needAllowed(actor: Actor, { userOnly, usesFiles }: Pick<Action, 'userOnly' | 'usesFiles'>): void {
  if (actor.kind === 'user') return
  if (userOnly) throw new Refusal(ONLY_THE_USER)
  if (usesFiles && actor.message !== undefined) {
    throw new Refusal('The Agent in the chat cannot reach files on this Mac. Ask the user to do it in HiggsFlow. They can drop a file onto the Board.')
  }
}

const TYPES: Record<string, string> = {
  string: 'text', number: 'a number', int: 'a whole number', boolean: 'true or false', array: 'a list', object: 'a set of named values',
}

/** Used where an input's own description has no message. */
function explain(issue: z.core.$ZodRawIssue): string {
  const field = issue.path?.length ? `"${issue.path.join('.')}"` : 'The input'
  if (issue.code === 'unrecognized_keys') return `"${issue.keys[0]}" is not something this Action knows.`
  if (issue.code === 'invalid_type' && issue.input === undefined) return `${field} is missing.`
  if (issue.code === 'invalid_type') return `${field} must be ${TYPES[issue.expected] ?? issue.expected}.`
  if (issue.code === 'invalid_value') return `${field} must be one of: ${issue.values.join(', ')}.`
  return `${field} is not allowed to have this value.`
}

export function checkInput<Input extends z.ZodType>(action: Pick<Action<string, Input>, 'input'>, input: unknown): z.output<Input> {
  const checked = action.input.safeParse(input, { error: explain })
  if (!checked.success) throw new Refusal(checked.error.issues[0]!.message)
  return checked.data
}
