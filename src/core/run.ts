import type { Actor, Outcome } from '../shared/changes'
import { findAction } from './actions'
import { checkInput, StageAgain, type Action, type Ready, type Staging } from './actions/action'
import { folderOf, type Files } from './files'
import type { Generator } from './generator'
import { KnownModels, ModelNeeded } from './models'
import { notSaved, Refusal } from './refusal'
import { save, type Surroundings } from './save'

/** An Action somebody asks for, with its input not checked yet. */
export interface Asked {
  action: string
  input: unknown
}

/** An Action that may be tried: its input was checked, and the files it adds are staged. */
export interface Prepared extends Ready {
  action: Action
  input: unknown
}

export const refusalOf = (error: Refusal): Outcome =>
  ({ ok: false, reason: error.message, ...(error.reasons && { reasons: error.reasons }) })

/** Everything that has to be done before the transaction, or why the Actions are refused. */
export async function prepare(staging: Staging, asked: Asked[]): Promise<Prepared[] | { refused: Outcome }> {
  const prepared: Prepared[] = []
  try {
    if (!asked.length) throw new Refusal('Give at least one Action.')
    for (const { action: name, input } of asked) {
      const action = findAction(name)
      if (action.alone && asked.length > 1) throw new Refusal(`"${name}" cannot be sent together with other Actions.`)
      prepared.push({ action, input: checkInput(action, input), staged: [] })
    }
    for (const each of prepared) if (each.action.stage) Object.assign(each, await each.action.stage(each.input, staging))
    return prepared
  } catch (error) {
    await staging.files.discard(prepared.flatMap(({ staged }) => staged))
    if (error instanceof Refusal) return { refused: refusalOf(error) }
    console.error(`Not prepared: ${asked.map(({ action }) => action).join(', ')}`, error)
    return { refused: { ok: false, reason: notSaved(error) } }
  }
}

export interface Attempt {
  outcome: Outcome
  /** Models used without their descriptions. */
  wanted: Iterable<string>
}

/**
 * Does Actions completely, with one Activity entry and a new revision, or not at all. Each sees what those before it did.
 * Throws `StageAgain` if they have to be prepared anew, and `ModelNeeded` if one needs a description that is neither known nor among the `unavailable` ones.
 */
export async function runActions(
  surroundings: Surroundings & { generator: Generator; files: Files }, actor: Actor, asked: Prepared[], unavailable: ReadonlySet<string>,
): Promise<Attempt> {
  const { files } = surroundings
  try {
    const { change, result } = await save(surroundings, actor, async (rows, sql) => {
      const models = new KnownModels(rows, unavailable)
      const summaries: string[] = []
      const results: unknown[] = []
      for (const { action, input, staged, found } of asked) {
        const done = await action.run({
          input, rows, models, staged, found, credits: surroundings.generator.credits, now: surroundings.now(),
          place: (each, projectId, named) => files.place(sql, each, projectId, named),
          placeFolder: (each, projectId) => files.placeFolder(sql, each, projectId),
          isMissing: async (result) => files.isMissing(await folderOf(sql, result.projectId), result),
        })
        summaries.push(done.summary)
        results.push(done.result)
      }
      return { actions: asked.map(({ action }) => action.name), summary: together(summaries), result: { results, wanted: models.wanted } }
    })
    return { outcome: { ok: true, change, result: result.results }, wanted: result.wanted }
  } catch (error) {
    await files.takeBack(asked.flatMap(({ staged }) => staged))
    if (error instanceof ModelNeeded || error instanceof StageAgain) throw error
    if (error instanceof Refusal) return { outcome: refusalOf(error), wanted: [] }
    console.error(`Not saved: ${asked.map(({ action }) => action.name).join(', ')}`, error)
    return { outcome: { ok: false, reason: notSaved(error) }, wanted: [] }
  }
}

/** One sentence for undo: "delete Anna", or "add Image and 1 more change". */
function together([first, ...others]: string[]): string {
  if (!others.length) return first!
  return `${first} and ${others.length} more ${others.length === 1 ? 'change' : 'changes'}`
}
