import { leftOf } from '../shared/budget'
import { existing } from './actions/board'
import type { RowStore } from './rows'

/**
 * Takes the Runs an Agent is about to start, which take this many Credits together, from the Budget of their Project: all of them, or
 * none if they do not fit. False if the user has to be asked.
 *
 * It belongs into the transaction that starts them. Only one is open at a time, so no two can use the same Credits.
 */
export async function takeFromBudget(rows: RowStore, projectId: string, credits: number): Promise<boolean> {
  const project = await existing(rows, 'projects', projectId)
  const left = leftOf(project, await rows.all('runs', { projectId }), await rows.all('jobs', { projectId }))
  // Of one that is used up nothing can be taken, not even a Run that is free.
  if (!project.budget || !left || credits > left) return false
  for (const { table, before, after } of rows.changes) {
    if (table === 'runs' && !before && after?.state === 'running') await rows.update('runs', after.id, { budgetId: project.budget.id })
  }
  return true
}
