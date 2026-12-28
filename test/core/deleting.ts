import { readdir, rename } from 'node:fs/promises'
import { basename, join } from 'node:path'
import type { Core, CoreOptions } from '../../src/core'
import { accepted, emptyFolder, newDataFolder, openTestCore } from './helper'

/** A core with a stand-in for the system Trash. */
export async function macWithTrash(options: CoreOptions = {}) {
  const [data, trash] = [await newDataFolder(), await emptyFolder()]
  const files = join(data, 'files')
  const moveToTrash = (path: string) => rename(path, join(trash, basename(path)))
  const all = { filesFolder: files, moveToTrash, ...options }
  const openAgain = (more: CoreOptions = {}) => openTestCore(data, { ...all, ...more })
  return { data, files, trash, moveToTrash, openAgain, core: await openAgain() }
}
export const visible = async (folder: string) => (await readdir(folder)).filter((name) => !name.startsWith('.')).toSorted()
export const projectNames = async (core: Core) => (await core.snapshot()).rows.projects.map(({ name }) => name)

/** Imports a Project file, and gives what is in the new Project. */
export const importedFrom = async (core: Core, path: string) => {
  const { id } = await accepted<{ id: string }>(core, 'import_project', { path })
  const { rows } = await core.snapshot()
  const own = <Row extends { projectId: string }>(all: Row[]) => all.filter(({ projectId }) => projectId === id)
  return { id, nodes: own(rows.nodes), links: own(rows.links), results: own(rows.results), runs: own(rows.runs), jobs: own(rows.jobs) }
}

/** Calls `during` each time an export has read the Project and is about to be written. */
export function whileExporting(during: (time: number) => Promise<unknown>) {
  let times = 0
  return async (folder: string) => {
    if (basename(folder) === 'Film') await during(++times)
    return 1e12
  }
}
