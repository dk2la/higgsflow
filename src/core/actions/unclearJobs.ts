import { z } from 'zod'
import { Refusal } from '../refusal'
import { defineAction } from './action'
import { existing, nameOf } from './board'

/** It becomes an argument for Higgsfield's CLI, where one could also be a flag or name a file. */
const higgsfieldId = z.string().regex(/^[a-z0-9][a-z0-9_-]*$/i, 'This is no id of a Job on Higgsfield.')

export const answerUnclearJob = defineAction({
  name: 'answer_unclear_job',
  description: 'Settles an unclear Job, of which nobody knows whether Higgsfield took it: says which Job on Higgsfield it is, whose Result then comes to its Node, or that none of them is it. Nothing is sent, and the Credits count either way.',
  input: z.strictObject({
    id: z.string().describe('The id of the unclear Job.'),
    higgsfieldId: higgsfieldId.nullable().describe('What Higgsfield calls the Job that it is, or null if none is.'),
  }),
  // Whatever Higgsfield made is made and paid for, as after `generate`.
  undoable: 'stays',
  // It is about money the user has spent already.
  userOnly: true,
  async run({ input: { id, higgsfieldId }, rows }) {
    const job = await existing(rows, 'jobs', id)
    const run = (await rows.get('runs', job.runId))!
    const summary = higgsfieldId === null ? `say that no Job on Higgsfield was for ${nameOf(run)}` : `take a Job from Higgsfield for ${nameOf(run)}`
    // Asked for twice, or in two windows.
    if (higgsfieldId !== null && job.higgsfieldId === higgsfieldId) return { summary }
    if (job.state !== 'unclear' || run.practice) throw new Refusal('It is known by now what became of this result.')
    if (higgsfieldId === null) {
      // Not `failed`, which would give its Credits back to the Budget: Higgsfield may have taken it all the same.
      await rows.update('jobs', id, { state: 'unrecognised', reason: 'Not recognised on Higgsfield.' })
      return { summary }
    }
    if ((await rows.all('jobs', { higgsfieldId })).length) throw new Refusal('This belongs to another result by now. Look again.')
    // Higgsfield can list a Job before it has told its id to whoever sent it. Then the same one would bring two Results.
    for (const { runId } of await rows.all('jobs', { state: 'sending' })) {
      if ((await rows.get('runs', runId))!.modelId !== run.modelId) continue
      throw new Refusal('HiggsFlow is sending something to the same Model at this moment, and this could be it. Look again in a moment.')
    }
    await rows.update('jobs', id, { state: 'accepted', higgsfieldId, reason: null })
    await rows.update('runs', run.id, { state: 'running' })
    return { summary }
  },
})
