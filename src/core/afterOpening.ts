import type { PGlite } from '@electric-sql/pglite'
import { SAMPLE_MODELS } from '../shared/sampleModels'
import { RowStore } from './rows'

/** Puts right what the last use left behind, before anybody reads. It is not in the Activity: nobody did it. */
export async function tidyAfterOpening(database: PGlite): Promise<void> {
  await database.transaction(async (sql) => {
    const rows = new RowStore(sql)
    // Without a list yet, a few Models keep the Board usable when Higgsfield's CLI is missing or signed out.
    if (!(await rows.all('models')).length) {
      for (const [position, model] of SAMPLE_MODELS.entries()) await rows.insert('models', { ...model, listed: true, position })
    }
    // Nothing goes on with a Run after the app quit (#83 shows it on its Node). Left as running, it would block the Node.
    for (const run of await rows.all('runs', { state: 'running' })) await rows.update('runs', run.id, { state: 'interrupted' })
  })
}
