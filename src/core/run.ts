import type { Actor, Outcome } from '../shared/changes'
import { findAction, type KnownAction } from './actions'
import { checkInput, needAllowed, StageAgain, type Ready, type Staging } from './actions/action'
import { existing } from './actions/board'
import { ApprovalNeeded, creditsOf, needApproved, wantedRuns, type Wanted } from './approvals'
import { takeFromBudget } from './budget'
import { projectName } from './deleting'
import { measureIn, missingIn, type Files } from './files'
import type { Generator } from './generator'
import { KnownModels, ModelNeeded } from './models'
import { overwrittenBy } from './overwritten'
import { PriceNeeded, type PlannedRuns } from './prices'
import { failedOutcome, Refusal } from './refusal'
import type { RowStore } from './rows'
import { projectOf, save, type Surroundings } from './save'
import { refusedByStop, type Stop } from './stopping'

/** An Action somebody asks for, with its input not checked yet. */
export interface Asked {
  action: string
  input: unknown
}

/** With the ids it gave to what it made, so that it gives the same ones when it is tried again. */
export interface Kept extends Asked {
  ids: string[]
}

/** Holds back an Agent until the user has decided. */
export interface Gate {
  /** What the user approved. `null` before they were asked. */
  approved: Wanted | null
}

/** An Action that may be tried: its input was checked, and the files it adds are staged. */
export interface Prepared extends Ready {
  action: KnownAction
  input: unknown
  ids: string[]
}

/**
 * Everything that has to be done before the transaction, or why the Actions are refused. Nothing for a deletion that still has to be
 * `approved`, and nothing more after a `stop`.
 */
export async function prepare(staging: Staging, asked: Kept[], approved: boolean, stop: Stop): Promise<Prepared[] | { refused: Outcome }> {
  const prepared: Prepared[] = []
  let at: number | undefined
  try {
    stop.signal.throwIfAborted()
    if (!asked.length) throw new Refusal('Give at least one Action.')
    for (const [index, { action: name, input, ids }] of asked.entries()) {
      at = index
      const action = findAction(name)
      needAllowed(staging.actor, action)
      if (action.alone && asked.length > 1) throw new Refusal(`"${name}" cannot be sent together with other Actions.`)
      prepared.push({ action, input: checkInput(action, input), staged: [], ids })
    }
    for (const [index, each] of prepared.entries()) {
      at = index
      stop.signal.throwIfAborted()
      if (each.action.stage && (approved || each.action.needsApproval !== 'deletion')) Object.assign(each, await each.action.stage(each.input, staging))
    }
    return prepared
  } catch (error) {
    await staging.files.discard(prepared.flatMap(({ staged }) => staged))
    if (stop.signal.aborted) return { refused: refusedByStop(stop) }
    return { refused: failedOutcome(error, prepared[at ?? 0]?.action.name, asked.length > 1 ? at : undefined) }
  }
}

export interface Attempt {
  outcome: Outcome
  /** Models used without their descriptions. */
  wanted: Iterable<string>
}

/**
 * Does Actions completely, with one Activity entry and a new revision, or not at all. Each sees what those before it did.
 * Throws `StageAgain` if they have to be prepared anew, `ModelNeeded` if one needs a description that is neither known nor among
 * the `unavailable` ones, and `PriceNeeded` if they are about to start `runs` whose prices have to be asked for first. With a
 * `gate`, throws `ApprovalNeeded` in place of doing what the user has to decide about: deleting a Project, and Runs that do not fit
 * its Budget.
 */
export async function runActions(
  surroundings: Surroundings & { generator: Generator; files: Files }, actor: Actor, asked: Prepared[], runs: PlannedRuns,
  unavailable: ReadonlySet<string>, gate: Gate | null,
): Promise<Attempt> {
  const { files } = surroundings
  let at: number | undefined
  try {
    const { change, result, entry } = await save(surroundings, actor, async (rows, sql) => {
      const models = new KnownModels(rows, unavailable)
      const summaries: string[] = []
      const last: string[] = []
      const results: unknown[] = []
      let field: string | undefined
      let unpriced: PriceNeeded | undefined
      for (const [index, { action, input, staged, found, ids }] of asked.entries()) {
        at = index
        if (gate && !gate.approved && action.needsApproval === 'deletion') {
          const { id, name } = await existing(rows, 'projects', (input as { id: string }).id)
          needApproved({ about: 'deletion', project: { id, name: projectName(name) }, runs: [], others: 0, files: [], overwritten: new Map() }, null)
        }
        let made = 0
        const done = await action.run({
          input, rows, models, staged, found, runs, practice: surroundings.generator.practice ?? false, now: surroundings.now(),
          notYet: (order) => surroundings.generator.notYet?.(order) ?? null,
          place: (each, projectId, named) => files.place(sql, each, projectId, named),
          placeFolder: (each, projectId) => files.placeFolder(sql, each, projectId),
          newId: () => (ids[made++] ??= crypto.randomUUID()),
          missing: missingIn(files, sql),
          measure: measureIn(files, sql),
        }).catch((error: unknown) => {
          // The others go on, so that the prices of all are asked for at once, or none if one of them is refused.
          if (error instanceof PriceNeeded) return void (unpriced = error)
          throw error
        })
        if (!done) continue
        // What undo takes back is named first.
        if (action.undoable === 'stays') last.push(done.summary)
        else summaries.push(done.summary)
        results.push(done.result)
        field = done.field
      }
      at = undefined
      if (unpriced) throw unpriced
      // By what is about to happen, not by what the Actions say about themselves.
      if (gate && runs.begun.length) {
        const wanted = await wantedBy(rows, asked, runs, files)
        // What the user was asked about once is theirs to decide, whatever fits the Budget by now.
        if (gate.approved || !(await takeFromBudget(rows, wanted.project.id, creditsOf(wanted)))) needApproved(wanted, gate.approved)
      }
      return {
        actions: asked.map(({ action }) => action.name), summary: together([...summaries, ...last]),
        undoable: asked.every(({ action }) => action.undoable !== false) && asked.some(({ action }) => action.undoable === undefined), ...(asked.length === 1 && { field }),
        result: { results, wanted: models.wanted },
      }
    })
    return { outcome: { ok: true, change, result: result.results, ...(entry !== undefined && { entry }) }, wanted: result.wanted }
  } catch (error) {
    await files.takeBack(asked.flatMap(({ staged }) => staged))
    if ([ModelNeeded, PriceNeeded, StageAgain, ApprovalNeeded].some((each) => error instanceof each)) throw error
    return { outcome: failedOutcome(error, asked[at ?? 0]?.action.name, asked.length > 1 ? at : undefined), wanted: [] }
  }
}

async function wantedBy(rows: RowStore, asked: Prepared[], runs: PlannedRuns, files: Files): Promise<Wanted> {
  // Refuses what does not belong together before the user is asked about it.
  projectOf(rows.changes)
  const project = await existing(rows, 'projects', runs.begun[0]!.plan.projectId)
  return {
    about: 'credits', project: { id: project.id, name: projectName(project.name) }, runs: wantedRuns(runs),
    others: asked.length - runs.begun.length,
    files: await Promise.all(asked.flatMap(({ staged }) => staged).map((each) => files.hashOfAll(each))),
    overwritten: await overwrittenBy(rows, rows.changes),
  }
}

/** One sentence for undo: "delete Anna", or "add Image and 1 more change". */
function together([first, ...others]: string[]): string {
  if (!others.length) return first!
  return `${first} and ${others.length} more ${others.length === 1 ? 'change' : 'changes'}`
}
