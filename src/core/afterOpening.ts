import type { PGlite, Transaction } from '@electric-sql/pglite'
import type { Actor, Rows } from '../shared/changes'
import { goesOn, missingResults } from '../shared/runs'
import { SAMPLE_MODELS } from '../shared/sampleModels'
import { endInterruptedAnswers } from './conversations'
import { RowStore } from './rows'

/**
 * Puts right what the last use left behind, before anybody reads. It is not in the Activity: nobody did it. The Jobs that `waited` when
 * the user restarted the app are left as they are.
 */
export async function tidyAfterOpening(database: PGlite, waited: ReadonlySet<string> = new Set()): Promise<void> {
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
      let goesOnNow = false
      for (const job of (await rows.all('jobs', { runId: run.id })).filter(goesOn)) {
        // Higgsfield goes on with what it accepted. What waited is not sent any more: nothing starts, and costs Credits, just because
        // the app was opened. Only a restart is no reason to give up what the user asked for.
        if (!run.practice && (job.state === 'accepted' || waited.has(job.id))) {
          goesOnNow = true
          // The upload ended with the app, and begins again when it is the turn of the Job.
          if (job.state === 'uploading') await rows.update('jobs', job.id, { state: 'waiting' })
        } else await rows.update('jobs', job.id, { state: 'failed', reason: 'HiggsFlow was closed before that.' })
      }
      // `unfinishedJobs` finds them.
      if (goesOnNow) continue
      const missing = missingResults(run, await rows.all('results', { runId: run.id }))
      await rows.update('runs', run.id, { state: missing ? 'interrupted' : 'done' })
    }
    await endInterruptedAnswers(sql)
  })
}

/**
 * After tidying: every Job to go on with, and who asked for it. Those that Higgsfield has come first, because they are on their way.
 */
export async function unfinishedJobs(sql: Transaction): Promise<{ run: Rows['runs']; job: Rows['jobs']; actor: Actor }[]> {
  const rows = new RowStore(sql)
  const found: { run: Rows['runs']; job: Rows['jobs']; actor: Actor }[] = []
  for (const run of await rows.all('runs', { state: 'running' })) {
    const { rows: [begun] } = await sql.query<{ actor: Actor }>(
      'SELECT actor FROM activity WHERE project_id = $1 AND changes @> $2 ORDER BY id LIMIT 1', [run.projectId, [{ table: 'runs', id: run.id }]],
    )
    for (const job of await rows.all('jobs', { runId: run.id })) {
      if (goesOn(job)) found.push({ run, job, actor: begun?.actor ?? { kind: 'user' } })
    }
  }
  return found.toSorted((a, b) => Number(a.job.state === 'waiting') - Number(b.job.state === 'waiting'))
}
