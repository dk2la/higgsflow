import { z } from 'zod'
import { isGivenUp } from '../../shared/runs'
import { Refusal } from '../refusal'
import { defineAction } from './action'
import { existing, nameOf } from './board'

export const fetchAgain = defineAction({
  name: 'fetch_again',
  description: 'Fetches the files of a Run once more that Higgsfield made and HiggsFlow gave up on, because each try brought nothing it could use. They are paid for already: nothing is generated and it takes no Credits. The Results arrive later.',
  input: z.strictObject({ id: z.string().describe('The id of the Run.') }),
  // Nothing on the Board changes until something arrives, which undo leaves alone too.
  undoable: 'stays',
  async run({ input: { id }, rows }) {
    const run = await existing(rows, 'runs', id)
    const givenUp = (await rows.all('jobs', { runId: id })).filter(isGivenUp)
    if (!givenUp.length) throw new Refusal(`There is nothing of "${nameOf(run)}" to fetch again.`)
    for (const job of givenUp) await rows.update('jobs', job.id, { state: 'accepted', reason: null })
    await rows.update('runs', id, { state: 'running' })
    return { summary: `fetch the Results of ${nameOf(run)} again` }
  },
})
