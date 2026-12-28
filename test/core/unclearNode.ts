import { expect, vi } from 'vitest'
import { Refusal, Unclear, type Core } from '../../src/core'
import { creditsUsed, GIVEN_UP } from '../../src/shared/runs'
import type { Actor } from '../../src/shared/changes'
import { recordedModel } from '../standIn'
import { ENOUGH, newProject, USER, type testGenerator } from './helper'

type Fake = ReturnType<typeof testGenerator>
type Settings = { variants?: number; settings?: Record<string, string | number>; modelId?: string }

/** Every Job of the Project was sent, or will not be. */
export const settled = (core: Core, projectId: string) => expect.poll(async () => (await core.snapshot()).rows.jobs
  .some((job) => job.projectId === projectId && ['waiting', 'uploading', 'sending'].includes(job.state))).toBe(false)

/** Generates on a Node, by default for the user, and no answer comes for any of its Jobs. Gives the id of the Run. */
export async function generateUnclear(
  core: Core, fake: Fake, film: Awaited<ReturnType<typeof newProject>>, nodeId: string, actor: Actor = USER,
): Promise<string> {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const take = fake.answers.send
  fake.answers.send = () => Promise.reject(new Unclear('The connection was lost.'))
  const outcome = await core.run(actor, 'generate', { id: nodeId, credits: ENOUGH })
  if (!outcome.ok) throw new Error(outcome.reason)
  await settled(core, film.id)
  fake.answers.send = take
  return (outcome.result as { id: string }).id
}

/** Generates on a Node, and Higgsfield makes a Result whose file is given up. Gives the id of the Run. */
export async function generateGivenUp(core: Core, fake: Fake, film: Awaited<ReturnType<typeof newProject>>, nodeId: string): Promise<string> {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const { id } = await film.generate(nodeId)
  // So it ends after ten tries, which take minutes.
  await fake.fail((await film.node(nodeId)).name, new Refusal(`Higgsfield did not hand out the file. ${GIVEN_UP}`))
  await expect.poll(async () => (await core.snapshot()).rows.runs.find((run) => run.id === id)!.state).toBe('failed')
  return id
}

/** A Project of its own with a Node "Anna", "red coat", and one Run of which nobody knows what became. */
export async function unclearNode(core: Core, fake: Fake, { variants = 1, settings = {}, modelId = 'gpt_image_2_5' }: Settings = {}) {
  const film = await newProject(core)
  const anna = await film.add(recordedModel(modelId).kind, 'Anna', 'red coat', modelId)
  for (const [name, value] of Object.entries(settings)) await film.act('change_setting', { id: anna, name, value })
  await film.act('change_variants', { id: anna, variants })
  const run = await generateUnclear(core, fake, film, anna)
  const rows = async (from = core) => {
    const all = (await from.snapshot()).rows
    return { runs: all.runs.filter(({ projectId }) => projectId === film.id), jobs: all.jobs.filter(({ projectId }) => projectId === film.id) }
  }
  const jobs = (await rows()).jobs.map(({ id }) => id)
  return {
    film, anna, run, jobs, rows,
    answer: (higgsfieldId: string | null, id = jobs[0]!) => film.act('answer_unclear_job', { id, higgsfieldId }),
    /** How the Runs and then the Jobs of the Project stand. */
    states: async (from = core) => { const { runs, jobs } = await rows(from); return [...runs, ...jobs].map(({ state }) => state) },
    used: async () => { const { runs, jobs } = await rows(); return creditsUsed(runs, jobs) },
  }
}
