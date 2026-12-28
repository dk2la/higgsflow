import type { Step } from './changes'
import { inCreditsOrFree } from './credits'
import type { HiggsfieldProblem } from './higgsfield'
import type { RunAction } from './resultRuns'

/** A Run an Agent wants to start. */
export interface AskedRun {
  /** Not on the Board yet if the Node is only made together with the Run. Empty for a Result that belongs to none. */
  nodeId: string
  name: string
  /** What it does: generate on the Node, or something with one Result of it. */
  action: RunAction
  /** How many Results. */
  count: number
  /** For all of them together. */
  credits: number
}

/** What an Agent wants to do and only the user can decide. Nothing of it is done before, and nothing about it is saved. */
export interface Approval {
  id: string
  /** The name of the Agent that asks. */
  agent: string
  /** The message of the chat it asks for. `null` for an Agent the user connected. */
  message: string | null
  /** What the user decides about: spending Credits, or deleting the Project. */
  about: 'credits' | 'deletion'
  /** May not be there yet if it is only made together with the Runs. */
  project: { id: string; name: string }
  /** All Runs it is about, in the order in which they start. None for a deletion. */
  runs: AskedRun[]
  /** Of all Runs together. */
  results: number
  credits: number
  /** How many other Actions wait together with them. */
  others: number
  /** Why the user is asked once more after they had approved, as a sentence. */
  again: string | null
  askedAt: number
  /** `approved` while it is being done. */
  state: 'waiting' | 'approved'
}

/**
 * What became of it. `done`: with what each Action returned, and the step that undoes them if there is one. `declined`: `why` in the
 * words of the user, if they gave any. `refused`: the user approved, but it could not be done, and why. `withinBudget` when nobody
 * had to decide any more, because the Agent started another Run on one of the Nodes within the Budget.
 */
export type ApprovalEnd =
  | { state: 'done'; results: unknown[]; step: Step | null; withinBudget?: true }
  | { state: 'declined'; why: string | null }
  | { state: 'refused'; reason: string }

/** How it stands with something an Agent asked for. */
export interface ApprovalState {
  approval: Approval
  /** `null` while it waits or is being done. */
  end: ApprovalEnd | null
}

/**
 * Whether the answer of the user was carried out. `approval` is there if they are asked once more, and `problem` if that is because of
 * how things stand with Higgsfield, which they can put right.
 */
export type Answered = { ok: true } | { ok: false; reason: string; approval?: Approval; problem?: HiggsfieldProblem['kind'] }

export const inResults = (count: number): string => `${count} ${count === 1 ? 'result' : 'results'}`

const WANTS: Record<RunAction, string> = { generate: 'generate', upscale_result: 'upscale', remove_background: 'remove the background of' }

/** What is asked, for the user: "Claude Code wants to generate 4 results", or "to upscale “Anna”". */
export function questionOf({ agent, about, project, runs, results }: Approval): string {
  if (about === 'deletion') return `${agent} wants to delete “${project.name}”`
  const [first, ...others] = runs
  const action = first && others.every((run) => run.action === first.action) ? first.action : 'generate'
  return `${agent} wants to ${WANTS[action]} ${action !== 'generate' && !others.length ? `“${first!.name}”` : inResults(results)}`
}

/** What a Run gives, beside its name: "3 results", or what is done with the one it is about. */
export const givenBy = ({ action, count }: AskedRun): string =>
  (action === 'generate' ? inResults(count) : action === 'upscale_result' ? 'upscaled' : 'background removed')

/** What it takes, in a few words: "Anna (3), Max · 8 credits". */
export const pricesOf = ({ runs, credits }: Approval): string =>
  `${runs.map((run) => (run.action !== 'generate' ? `${run.name} (${givenBy(run)})` : run.count > 1 ? `${run.name} (${run.count})` : run.name)).join(', ')} · ${inCreditsOrFree(credits)}`
