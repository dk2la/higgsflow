import type { PGlite } from '@electric-sql/pglite'
import { missingResults } from '../shared/runs'
import { SAMPLE_MODELS } from '../shared/sampleModels'
import { endInterruptedAnswers } from './conversations'
import { RowStore } from './rows'

/** Puts right what the last use left behind, before anybody reads. It is not in the Activity: nobody did it. */
export async function tidyAfterOpening(database: PGlite): Promise<void> {
  await database.transaction(async (sql) => {
    const rows = new RowStore(sql)
    // Without a list yet, a few Models keep the Board usable when Higgsfield's CLI is missing or signed out.
    if (!(await rows.all('models')).length) {
      for (const [position, model] of SAMPLE_MODELS.entries()) await rows.insert('models', { ...model, listed: true, position })
    }
    // Nobody can know whether Higgsfield took one that was just being sent. It is never sent again.
    for (const { id } of await rows.all('jobs', { state: 'sending' })) await rows.update('jobs', id, { state: 'unclear' })
    // Nothing goes on with a Run after the app quit, and it is not started again by itself: that could cost Credits twice.
    for (const run of await rows.all('runs', { state: 'running' })) {
      const missing = missingResults(run, await rows.all('results', { runId: run.id }))
      await rows.update('runs', run.id, { state: missing ? 'interrupted' : 'done' })
    }
    await endInterruptedAnswers(sql)
  })
}
