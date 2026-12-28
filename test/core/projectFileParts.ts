import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { buffer } from 'node:stream/consumers'
import * as yazl from 'yazl'
import type { Core } from '../../src/core'
import { accepted, emptyFolder, projectOf } from './helper'

/** What tests use to look into Project files and to change them. */

// oxlint-disable-next-line typescript/no-explicit-any
export type Data = any
export interface Part { name: string; content: Buffer; options?: Partial<yazl.Options> }

/** What is in the archive. Reads only archives as this app writes them. */
export async function partsOf(path: string): Promise<Part[]> {
  const { openPromise } = await import('yauzl')
  const archive = await openPromise(path, { lazyEntries: true, autoClose: false })
  const parts: Part[] = []
  for await (const entry of archive.eachEntry()) parts.push({ name: entry.fileName, content: await buffer(await archive.openReadStreamPromise(entry)) })
  archive.close()
  return parts
}
export async function archiveOf(parts: Part[], change = (bytes: Buffer): Buffer => bytes): Promise<string> {
  const archive = new yazl.ZipFile()
  for (const { name, content, options } of parts) archive.addBuffer(content, name, { compress: false, ...options })
  archive.end()
  const path = join(await emptyFolder(), 'Bad.higgsflow')
  await writeFile(path, change(await buffer(archive.outputStream)))
  return path
}
/** The same file with other data or other parts. */
export async function rebuilt(path: string, change: (data: Data) => void, more = (parts: Part[]): Part[] => parts): Promise<string> {
  const [data, ...media] = await partsOf(path)
  const json: Data = JSON.parse(data!.content.toString())
  change(json)
  return archiveOf(more([{ ...data!, content: Buffer.from(JSON.stringify(json)) }, ...media]))
}

/** Another Project with the same in it, as if an older version had made it: whatever was generated is practice. */
export async function asPractice(core: Core, { id }: { id: string }) {
  const path = join(await emptyFolder(), 'Film.higgsflow')
  await accepted(core, 'export_project', { id, path })
  const before = await rebuilt(path, ({ runs, results }) => {
    for (const run of runs) run.practice = true
    for (const result of results) result.practice = result.origin === 'generated'
  })
  return projectOf(core, (await accepted<{ id: string }>(core, 'import_project', { path: before })).id)
}
