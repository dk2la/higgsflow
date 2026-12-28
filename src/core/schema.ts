import type { Transaction } from '@electric-sql/pglite'
import { modelGroups } from './migrations/1-model-groups'
import { board } from './migrations/2-board'
import { files } from './migrations/3-files'
import { prototype } from './migrations/4-prototype'
import { undo } from './migrations/5-undo'
import { deletions } from './migrations/6-deletions'
import { turns } from './migrations/7-turns'
import { jobs } from './migrations/8-jobs'
import { parts } from './migrations/9-parts'
import { conversations } from './migrations/10-conversations'
import { voices } from './migrations/11-voices'
import { cameFrom } from './migrations/12-came-from'
import { budgets } from './migrations/13-budgets'
import { knownFiles } from './migrations/14-known-files'
import { resultRuns } from './migrations/15-result-runs'
import { runActions } from './migrations/16-run-actions'
import { Refusal } from './refusal'

/**
 * The steps from an empty database to the current schema. The version of a database is how many of them it has had,
 * so a step that has reached a user is never changed: add another one at the end.
 */
const MIGRATIONS = [
  modelGroups, board, files, prototype, undo, deletions, turns, jobs, parts, conversations, voices, cameFrom, budgets, knownFiles,
  resultRuns, runActions,
]
export const LATEST_VERSION = MIGRATIONS.length

/** 0 for a database that was just created. */
export async function schemaVersion(sql: Transaction): Promise<number> {
  const { rows } = await sql.query<{ exists: boolean }>(`SELECT to_regclass('app_state') IS NOT NULL AS exists`)
  if (!rows[0]!.exists) return 0
  return (await sql.query<{ version: number }>('SELECT schema_version AS version FROM app_state')).rows[0]!.version
}

export async function upgradeSchema(sql: Transaction, from: number): Promise<void> {
  if (from > MIGRATIONS.length) {
    throw new Refusal('Your data was saved by a newer version of HiggsFlow. Install that version to open it.')
  }
  for (const step of MIGRATIONS.slice(from)) await sql.exec(step)
  await sql.query('UPDATE app_state SET schema_version = $1', [MIGRATIONS.length])
}
