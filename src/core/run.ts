import type { Actor, Outcome } from '../shared/changes'
import { findAction } from './actions'
import { checkInput } from './actions/action'
import type { Generator } from './generator'
import { KnownModels, ModelNeeded } from './models'
import { Pictures } from './pictures'
import { notSaved, Refusal } from './refusal'
import { save, type Surroundings } from './save'

/** An Action somebody asks for, with its input not checked yet. */
export interface Asked {
  action: string
  input: unknown
}

export interface Attempt {
  outcome: Outcome
  /** Models used without their descriptions. */
  wanted: Iterable<string>
}

/**
 * Does Actions completely, with one Activity entry and a new revision, or not at all. Each sees what those before it did.
 * Throws `ModelNeeded` if one needs a description that is neither known nor among the `unavailable` ones.
 */
export async function runActions(
  surroundings: Surroundings & { generator: Generator }, actor: Actor, asked: Asked[], unavailable: ReadonlySet<string>,
): Promise<Attempt> {
  try {
    if (!asked.length) throw new Refusal('Give at least one Action.')
    const checked = asked.map(({ action: name, input }) => {
      const action = findAction(name)
      return { action, input: checkInput(action, input) }
    })
    const { change, result } = await save(surroundings, actor, async (rows, sql) => {
      const models = new KnownModels(rows, unavailable)
      const summaries: string[] = []
      const results: unknown[] = []
      for (const { action, input } of checked) {
        const done = await action.run({
          input, rows, models, pictures: new Pictures(sql), credits: surroundings.generator.credits, now: surroundings.now(),
        })
        summaries.push(done.summary)
        results.push(done.result)
      }
      return { actions: checked.map(({ action }) => action.name), summary: together(summaries), result: { results, wanted: models.wanted } }
    })
    return { outcome: { ok: true, change, result: result.results }, wanted: result.wanted }
  } catch (error) {
    if (error instanceof ModelNeeded) throw error
    if (error instanceof Refusal) {
      return { outcome: { ok: false, reason: error.message, ...(error.reasons && { reasons: error.reasons }) }, wanted: [] }
    }
    console.error(`Not saved: ${asked.map(({ action }) => action).join(', ')}`, error)
    return { outcome: { ok: false, reason: notSaved(error) }, wanted: [] }
  }
}

/** One sentence for undo: "delete Anna", or "add Image and 1 more change". */
function together([first, ...others]: string[]): string {
  if (!others.length) return first!
  return `${first} and ${others.length} more ${others.length === 1 ? 'change' : 'changes'}`
}
