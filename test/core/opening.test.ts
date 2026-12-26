import { cp, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished } from 'vitest'
import { openCore } from '../../src/core'
import { accepted, newDataFolder, openTestCore } from './helper'

/** A data folder where opening cannot work: a file stands where the database should be. */
const brokenFolder = async () => {
  const folder = join(await newDataFolder(), 'data')
  await writeFile(folder, '')
  return folder
}

it('says so when the data cannot be opened', async () => {
  await expect(openCore(await brokenFolder())).rejects.toThrow(
    'HiggsFlow could not open your data. Nothing was deleted. Try starting HiggsFlow again.',
  )
})

it('says so when the data cannot be opened because the disk is full', async () => {
  await expect(openCore(await brokenFolder(), { freeSpace: async () => 0 })).rejects.toThrow(/because the disk is almost full\./)
})

it.each([
  ['empty', ''],
  ['cut short', '-4'],
  ['complete', '-42\n/pglite/data\n1798320652\n5432\n\n\n       20         1\n'],
])('opens although a crash left a lock file that is %s', async (_state, content) => {
  const folder = await newDataFolder()
  const core = await openTestCore(folder)
  await accepted(core, 'create_model_group', { name: 'Before the crash' })
  await core.close()
  await writeFile(join(folder, 'database', 'postmaster.pid'), content)
  const { rows } = await (await openTestCore(folder)).snapshot()
  expect(rows.modelGroups.map((group) => group.name)).toContain('Before the crash')
})

it('starts normally after a crash during the first creation', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'higgsflow-core-'))
  onTestFinished(() => rm(folder, { recursive: true, force: true }))
  // What a crash leaves under the temporary name: a database that is there only in part.
  await cp(join(await newDataFolder(), 'database'), join(folder, 'database.new'), { recursive: true })
  await rm(join(folder, 'database.new', 'global'), { recursive: true })
  const { revision, rows } = await (await openTestCore(folder)).snapshot()
  expect(revision).toBe(0)
  expect(rows.modelGroups).toHaveLength(5)
  expect(await readdir(folder)).toEqual(['database'])
})
