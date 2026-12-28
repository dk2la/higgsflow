import { expect, it } from 'vitest'
import { restoreBackup } from '../../src/core'
import { backupsIn, HOUR } from '../core/backupHelper'
import { newDataFolder, NOON, openTestCore } from '../core/helper'
import { openTestServer, status } from './helper'

it('does not let a removed Agent in again when a backup is restored', async () => {
  const folder = await newDataFolder()
  const core = await openTestCore(folder)
  const server = await openTestServer(core, { folder })
  const { address } = server.state()
  const { agent, secret } = await server.connect('Claude Code')
  await core.close() // makes the backup that is restored
  await server.close()
  const later = await openTestCore(folder)
  const again = await openTestServer(later, { folder })
  await again.remove(agent.id)
  await again.close()
  await later.close()

  expect(await backupsIn(folder)).not.toEqual([])
  await restoreBackup(folder, NOON, { now: () => NOON + HOUR })
  await openTestServer(await openTestCore(folder), { folder })
  expect(await status(address, secret)).toBe(401)
})
