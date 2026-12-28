import type { PGlite, Transaction } from '@electric-sql/pglite'
import type { Actor, Rows } from '../shared/changes'
import { goesOn, missingResults, SINCE_BACKUP } from '../shared/runs'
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
    for (const { id } of await rows.all('jobs', { state: 'sending' })) {
      await rows.update('jobs', id, { state: 'unclear', reason: 'HiggsFlow was closed while it was being sent.' })
    }
    for (const run of await rows.all('runs', { state: 'running' })) {
      // What waited is not sent any more: nothing starts, and costs Credits, just because the app was opened.
      const notSent = [...await rows.all('jobs', { runId: run.id, state: 'waiting' }), ...await rows.all('jobs', { runId: run.id, state: 'uploading' })]
      for (const { id } of notSent) {
        await rows.update('jobs', id, { state: 'failed', reason: 'HiggsFlow was closed before that.' })
      }
      const accepted = await rows.all('jobs', { runId: run.id, state: 'accepted' })
      // Higgsfield goes on with these, and `acceptedJobs` lets the app do so too.
      if (accepted.length && !run.practice) continue
      for (const { id } of accepted) await rows.update('jobs', id, { state: 'failed', reason: 'HiggsFlow was closed before that.' })
      const missing = missingResults(run, await rows.all('results', { runId: run.id }))
      await rows.update('runs', run.id, { state: missing ? 'interrupted' : 'done' })
    }
    await endInterruptedAnswers(sql)
  })
}

/**
 * For a backup, before anything else is put right. What still waited in it may have been sent since, and paid for: nobody knows. So the user
 * is asked, as about every Job that is unclear. When it was sent is not known either, only that it was not before Generate was pressed.
 */
export async function doubtWhatWaited(database: PGlite): Promise<void> {
  await database.transaction(async (sql) => {
    const rows = new RowStore(sql)
    for (const run of await rows.all('runs', { state: 'running', practice: false })) {
      for (const job of await rows.all('jobs', { runId: run.id })) {
        if (!['waiting', 'uploading'].includes(job.state)) continue
        await rows.update('jobs', job.id, { state: 'unclear', sentAt: run.startedAt, reason: SINCE_BACKUP })
      }
    }
  })
}

/** Everything Higgsfield took and whose Result is still to come, with who asked for it. For when nobody waits for it: after a start. */
export async function acceptedJobs(sql: Transaction): Promise<{ run: Rows['runs']; job: Rows['jobs'] & { higgsfieldId: string }; actor: Actor }[]> {
  const rows = new RowStore(sql)
  const found = []
  for (const run of await rows.all('runs', { state: 'running' })) {
    const { rows: [begun] } = await sql.query<{ actor: Actor }>(
      'SELECT actor FROM activity WHERE project_id = $1 AND changes @> $2 ORDER BY id LIMIT 1', [run.projectId, [{ table: 'runs', id: run.id }]],
    )
    for (const job of await rows.all('jobs', { runId: run.id })) {
      const { higgsfieldId } = job
      if (goesOn(job) && higgsfieldId !== null) found.push({ run, job: { ...job, higgsfieldId }, actor: begun?.actor ?? { kind: 'user' } as const })
    }
  }
  return found
}
