import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout } from 'node:timers/promises'
import { attempt } from './run.mjs'

/** The Mac looks at every new disk itself, for its search and for malware, and meanwhile often refuses what is asked of it. */
export async function hdiutil(...args) {
  for (let more = 10; ; more--) {
    const { ok, said } = await attempt('hdiutil', args)
    if (ok) return
    if (!more || !said.includes('Resource busy')) throw new Error(`hdiutil ${args[0]} failed: ${said}`)
    await setTimeout(2_000)
  }
}

/** Opens a disk image without Finder showing it, and calls `use` with the folder that has what is in it. */
export async function withDiskImage(image, use) {
  const disk = await mkdtemp(join(tmpdir(), 'higgsflow-disk-'))
  await hdiutil('attach', '-nobrowse', '-readonly', '-mountpoint', disk, image)
  try {
    return await use(disk)
  } finally {
    await hdiutil('detach', '-force', disk)
    await rm(disk, { recursive: true, force: true })
  }
}
