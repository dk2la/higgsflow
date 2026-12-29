import { join } from 'node:path'
import type { Transaction } from '@electric-sql/pglite'
import type { Actor } from '../shared/changes'
import { noteError } from '../shared/errorNotes'
import { projectName } from '../shared/names'
import type { Staging } from './actions/action'
import { existing } from './actions/board'
import type { Files } from './files'
import { exportProject, fingerprintOf, packProject, PROJECT_FILE_EXTENSION } from './projectFile'
import { Refusal } from './refusal'
import type { RowStore } from './rows'
import { save, type Entry, type Surroundings } from './save'

/**
 * Deleting a Project: an export is written into its folder, the folder goes to the system Trash, and the Project is removed.
 *
 * The folder is moved while the transaction that removes the Project is open, so nothing can change between the comparison with
 * the export and the removal, and the Project stays if moving fails. Only a crash or a failing database can come between the
 * move and the end of the transaction. For that the deletion is written down before it begins, and the next start finishes it.
 * Until then nothing in the Project may change: it would be lost, or make the folder again as if nothing had been deleted.
 */
export interface Deletion {
  /** What was exported. The Project may only be removed if it is still the same. */
  fingerprint: string
  /** Moves the folder. Throws a `Refusal` if it stays where it is. */
  toTrash(): Promise<void>
}

/** Said until the next start, for everything that would change such a Project: that would not be in the export. */
const halfDeletedReason = (name: string) => `The folder of "${name}" is in the Trash, but the Project could not be removed. Start HiggsFlow again to finish deleting it.`

/** Exports the Project into its folder, which is made if need be. `cancel` takes that back. */
export async function prepareDeletion(
  projectId: string, staging: Staging,
): Promise<{ deletion: Deletion; cancel(): Promise<string | undefined> }> {
  const { files, write, moveToTrash, actor, halfDeleted } = staging
  const id = crypto.randomUUID()
  const { name, folder, file } = await write(async (rows, sql) => {
    const project = await existing(rows, 'projects', projectId)
    const reason = halfDeleted.get(projectId)
    if (reason) throw new Refusal(reason)
    const chosen = await files.chooseFolder(sql, projectId)
    const free = await files.freeName(chosen, project.name, PROJECT_FILE_EXTENSION.slice(1))
    await sql.query('INSERT INTO deletions (id, project_id, actor, file) VALUES ($1, $2, $3, $4)', [id, projectId, actor, free])
    return { name: projectName(project.name), folder: chosen, file: free }
  })
  const cancel = async () => {
    // It stays written down, so that the next start can finish it.
    const reason = halfDeleted.get(projectId)
    if (reason) return reason
    await write((_, sql) => takeBack(sql, files, { id, projectId, folder, file }))
      .catch((error: unknown) => noteError('The export of a Project that was not deleted is still in its folder', error))
    return undefined
  }
  try {
    const path = await files.makeFolder(folder)
    const fingerprint = fingerprintOf(await exportProject(projectId, join(path, file), staging))
    await write((_, sql) => sql.query('UPDATE deletions SET fingerprint = $2 WHERE id = $1', [id, fingerprint]))
    return {
      cancel,
      deletion: {
        fingerprint,
        async toTrash() {
          await files.rememberTrashed(folder)
          const failure = await moveToTrash(path).then(() => null, (error: unknown) => error)
          if (!(await files.isGone(folder))) {
            throw new Refusal(`The folder of "${name}" could not be moved to the Trash, so the Project was not deleted.`, { cause: failure })
          }
          // Of no meaning once the transaction is through: then the Project is gone.
          halfDeleted.set(projectId, halfDeletedReason(name))
        },
      },
    }
  } catch (error) {
    await cancel()
    if (error instanceof Refusal) throw new Refusal(`"${name}" was not deleted, because it could not be saved as a file first. ${error.message}`, { cause: error })
    throw error
  }
}

/** Removes a Project with everything in it. Its files are not touched. */
export async function removeProject(rows: RowStore, projectId: string): Promise<Entry> {
  const { name } = await existing(rows, 'projects', projectId)
  for (const table of ['links', 'attachedAssets', 'results', 'jobs', 'runs', 'nodes'] as const) {
    for (const { id } of await rows.all(table, { projectId })) await rows.remove(table, id)
  }
  await rows.remove('projects', projectId)
  return { actions: ['delete_project'], summary: `delete ${projectName(name)}` }
}

interface Begun {
  id: string
  projectId: string
  folder: string
  file: string
}

/** Leaves the Project and its folder as they were before the deletion. Nothing may be exporting into the folder. */
async function takeBack(sql: Transaction, files: Files, { id, projectId, folder, file }: Begun): Promise<void> {
  if (await files.removeExport(folder, file)) {
    // As before it had any file: its folder will be named after what it is called then.
    await sql.query('UPDATE projects SET folder = NULL WHERE id = $1 AND NOT EXISTS (SELECT 1 FROM results WHERE project_id = $1 AND file IS NOT NULL)', [projectId])
  }
  await sql.query('DELETE FROM deletions WHERE id = $1', [id])
}

/**
 * Settles what a crash left of deletions, before anything else can change. If the folder is in the Trash, the Project is
 * removed, as the user wanted. Otherwise it stays, without the export. `begins` is called before the first one.
 */
export async function finishDeletions(
  surroundings: Surroundings & { files: Files; halfDeleted: Map<string, string> }, begins: () => void,
): Promise<void> {
  const { database, files, halfDeleted } = surroundings
  const { rows: begun } = await database.query<Begun & { name: string; actor: Actor; fingerprint: string | null }>(
    `SELECT deletions.id, project_id AS "projectId", name, folder, file, actor, fingerprint FROM deletions JOIN projects ON projects.id = project_id`,
  )
  if (begun.length) begins()
  for (const each of begun) {
    // Without the HiggsFlow folder nothing can be said. It may be on a disk that is not there now.
    if (!(await files.hasRoot())) return
    if (await files.isGone(each.folder)) {
      // The Project may have been changed after its removal failed. That is not in the export, so it has to stay.
      const removed = await save(surroundings, each.actor, async (rows) => {
        const project = await rows.get('projects', each.projectId)
        const isExported = project && fingerprintOf(await packProject(rows, project)) === each.fingerprint
        return { ...(isExported ? await removeProject(rows, each.projectId) : { actions: [], summary: '' }), result: isExported }
      }).catch((error: unknown) => {
        halfDeleted.set(each.projectId, halfDeletedReason(projectName(each.name)))
        throw error
      })
      if (removed.result) continue
    } else await files.removeUnfinished(each.folder)
    await database.transaction((sql) => takeBack(sql, files, each))
  }
}
