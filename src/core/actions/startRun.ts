import { creditsFor, inCredits, inCreditsLeft } from '../../shared/credits'
import type { Planned } from '../prices'
import { Refusal } from '../refusal'
import type { Context } from './action'

/** What a sentence says about a Run: what takes the Credits, such as `"Anna"`, and what to do to try again. */
interface Said {
  what: string
  again: string
}

const atStart = (sentence: string): string => sentence.charAt(0).toUpperCase() + sentence.slice(1)

/**
 * Saves a Run with its Jobs, which are sent once that is done. The only place that does it. Refuses one whose price is not known, that
 * takes more Credits than the user `agreed` to, or more than there are left. Gives the id of the Run.
 */
export async function startRun(
  { rows, runs, practice, now }: Pick<Context<unknown>, 'rows' | 'runs' | 'practice' | 'now'>, { plan, price, left }: Planned, agreed: number, { what, again }: Said,
): Promise<string> {
  if ('unknown' in price) throw new Refusal(`It is not known how many credits ${what} takes, so nothing was sent. ${price.unknown}`, { problem: price.problem })
  const total = creditsFor(price.credits, plan.count)
  if (!runs.approved && total > creditsFor(agreed, 1)) {
    throw new Refusal(agreed
      ? `${atStart(what)} takes ${inCredits(total)} now, not ${agreed}. Nothing was sent.`
      : `${atStart(what)} takes ${inCredits(total)}, which was not known before. Nothing was sent. ${again} if that is fine.`)
  }
  if (left !== null && total > left) {
    const but = (who: string) => `${atStart(what)} takes ${inCredits(total)}, but ${who} left for it. Nothing was sent.`
    // What is on the account of the user is no business of an Agent.
    throw new Refusal(but(`you have only ${inCreditsLeft(left)}`), { toAgents: but('the user has fewer') })
  }
  const id = crypto.randomUUID()
  await rows.insert('runs', {
    ...plan, id, state: 'running', credits: price.credits, practice, budgetId: null, startedAt: now, position: await rows.nextPosition(),
  })
  for (let job = 0; job < plan.count; job++) {
    await rows.insert('jobs', {
      id: crypto.randomUUID(), projectId: plan.projectId, runId: id, state: 'waiting', sentAt: null, higgsfieldId: null, reason: null,
      position: await rows.nextPosition(),
    })
  }
  return id
}
