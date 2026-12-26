import { z } from 'zod'
import type { Rows } from '../../shared/changes'
import type { Generator } from '../generator'
import type { KnownModels } from '../models'
import type { Files, Staged } from '../files'
import { Refusal } from '../refusal'
import type { RowStore } from '../rows'

export interface Context<Input> {
  input: Input
  /** The only way to read and write. Everything written is saved, recorded and sent to the window together. */
  rows: RowStore
  models: KnownModels
  /** What `stage` gave. */
  staged: Staged[]
  /**
   * Gives a staged file its name in the Project's folder, made from this name. Returns what to save as `file` of the Result.
   * It is taken back if the Action is refused later.
   */
  place(staged: Staged, projectId: string, named: Pick<Rows['results'], 'kind' | 'name'>): Promise<string>
  /** Whether the file of a Result is no longer where it should be. */
  isMissing(result: Rows['results']): Promise<boolean>
  /** What one Result costs. */
  credits: Generator['credits']
  now: number
}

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

export interface Action<Name extends string = string, Input extends z.ZodType = z.ZodType> {
  /** Also the name of the tool Agents get, so only lower case letters and underscores. */
  name: Name
  /** Tells an Agent what the Action does. */
  description: string
  /** An object that refuses unknown fields. Its messages are sentences for the user, its descriptions are for Agents. */
  input: Input
  /**
   * `false` for an Action that undo passes over, because it spends Credits or creates, imports or deletes a Project. Undo
   * then also passes over the Actions sent together with it. All others are undone from the rows they wrote.
   */
  undoable?: false
  /**
   * Gets files ready that the Action adds. This may take long: it happens before the transaction, and other Actions go first.
   * What is not placed is removed.
   */
  stage?(input: z.output<Input>, files: Files): Promise<Staged[]>
  /** Runs inside a transaction. Throw a `Refusal` to change nothing and tell the user why. */
  run(context: Context<z.output<Input>>): Promise<Done>
}

/** Only infers the types. */
export const defineAction = <const Name extends string, Input extends z.ZodType>(action: Action<Name, Input>): Action<Name, Input> => action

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

export function checkInput<Input extends z.ZodType>(action: Action<string, Input>, input: unknown): z.output<Input> {
  const checked = action.input.safeParse(input, { error: explain })
  if (!checked.success) throw new Refusal(checked.error.issues[0]!.message)
  return checked.data
}
