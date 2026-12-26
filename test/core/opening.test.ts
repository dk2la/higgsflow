import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { openCore } from '../../src/core'
import { newDataFolder } from './helper'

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
