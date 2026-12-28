import type { Core } from '../../src/core'
import type { Approval } from '../../src/shared/approvals'
import { leftOf } from '../../src/shared/budget'
import type { Actor, Outcome } from '../../src/shared/changes'
import { AGENT, newProject, openTestCore, testGenerator, USER } from './helper'

/** What the tests of Approvals share. */

/** What an Agent got that has to wait for the user. */
export function waits(outcome: Outcome): Approval {
  if (outcome.ok || !outcome.approval) throw new Error(outcome.ok ? 'It was done without asking' : outcome.reason)
  return outcome.approval
}
export const ask = async (core: Core, asked: [action: string, input: unknown][], agent: Actor = AGENT) =>
  waits(await core.runTogether(agent, asked.map(([action, input]) => ({ action, input }))))

/** How it stands with it now, for the Agent that asked. */
export const stands = (core: Core, { id }: Pick<Approval, 'id'>, agent = AGENT) => core.approval(agent, id)

export const runs = async (core: Core) => (await core.snapshot()).rows.runs

/** What Agents may still spend in the Project without asking. */
export async function left(core: Core, projectId: string): Promise<number | null> {
  const { rows } = await core.snapshot()
  return leftOf(rows.projects.find(({ id }) => id === projectId)!, rows.runs, rows.jobs)
}

/** Approves, which must make the core ask once more. Gives what it asks now. */
export async function askedAnew(core: Core, { id }: Approval): Promise<Approval> {
  const answered = await core.approve(USER, id)
  if (answered.ok || !answered.approval) throw new Error(answered.ok ? 'It was done' : answered.reason)
  return answered.approval
}

/** A Project with one Node that can generate. */
export async function filmWithAnna() {
  const fake = testGenerator()
  const core = await openTestCore(undefined, { generator: fake.generator })
  const film = await newProject(core)
  return { fake, core, film, anna: await film.add('image', 'Anna', 'red coat') }
}
