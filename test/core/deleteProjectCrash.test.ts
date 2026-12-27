import { cp, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { restoreBackup } from '../../src/core'
import { backupsIn, damage, HOUR, problemOf } from './backupHelper'
import { importedFrom, macWithTrash, projectNames, visible, whileExporting } from './deleting'
import { accepted, AGENT, emptyFolder, newProject, NOON, openTestCore, pictureFile } from './helper'

/**
 * What the disk holds when the app is killed at a moment of a deletion: the database is copied then, while a transaction may be
 * open, and the folders stay as they are at that moment. Gives the core as it opens afterwards.
 */
async function killedWhileDeleting(moment: 'exporting' | 'before the move' | 'after the move') {
  const killed = await emptyFolder()
  const kill = async (): Promise<never> => {
    await cp(join(mac.data, 'database'), join(killed, 'database'), { recursive: true })
    await cp(mac.files, join(killed, 'files'), { recursive: true })
    throw new Error('killed')
  }
  const mac = await macWithTrash({
    freeSpace: whileExporting(async () => {
      if (moment !== 'exporting') return
      await writeFile(join(mac.files, 'Film', `.${crypto.randomUUID()}.unfinished`), 'half an export')
      await kill()
    }),
    moveToTrash: async (path) => {
      if (moment === 'after the move') await mac.moveToTrash(path)
      await kill()
    },
  })
  const film = await newProject(mac.core, 'Film')
  const anna = await film.add('image', 'Anna', 'red coat')
  await film.picture(anna, 'a.png')
  await mac.core.run(AGENT, 'delete_project', { id: film.id })
  await mac.core.close()
  const open = () => openTestCore(killed, { moveToTrash: mac.moveToTrash })
  return { film, anna, files: join(killed, 'files'), trash: mac.trash, open }
}

it.each(['exporting', 'before the move'] as const)('keeps the whole Project after a crash while %s', async (moment) => {
  const { film, files, trash, open } = await killedWhileDeleting(moment)
  const core = await open()
  expect(await projectNames(core)).toContain('Film')
  expect(await core.missingFiles(film.id)).toEqual([])
  expect(await readdir(join(files, 'Film'))).toEqual(['Anna.png'])
  await accepted(core, 'delete_project', { id: film.id })
  expect(await visible(join(trash, 'Film'))).toEqual(['Anna.png', 'Film.higgsflow'])
})

it('finishes deleting after a crash when the folder is already in the Trash', async () => {
  const { film, files, trash, open } = await killedWhileDeleting('after the move')
  const core = await open()
  expect(await projectNames(core)).toEqual(['Example: rainy city'])
  expect(await core.activity(1)).toMatchObject([{ projectId: film.id, actor: AGENT, actions: ['delete_project'], summary: 'delete Film' }])
  expect(await visible(files)).toEqual(['Example rainy city'])
  expect((await importedFrom(core, join(trash, 'Film', 'Film.higgsflow'))).results).toHaveLength(1)
})

it('keeps a Project whose folder was put back from the Trash before the next start', async () => {
  const { film, files, trash, open } = await killedWhileDeleting('after the move')
  await rename(join(trash, 'Film'), join(files, 'Film'))
  const core = await open()
  expect(await projectNames(core)).toContain('Film')
  expect(await core.missingFiles(film.id)).toEqual([])
  expect(await readdir(join(files, 'Film'))).toEqual(['Anna.png'])
})

it('decides nothing after a crash while the HiggsFlow folder is not there', async () => {
  const { files, open } = await killedWhileDeleting('after the move')
  await rename(files, `${files} away`)
  const core = await open()
  expect(await projectNames(core)).toContain('Film')
  await core.close()
  await rm(files, { recursive: true, force: true })
  await rename(`${files} away`, files)
  expect(await projectNames(await open())).toEqual(['Example: rainy city'])
})

it('keeps a Project that was changed after its folder went to the Trash, because that is not in the export', async () => {
  const { film, anna, trash, files, open } = await killedWhileDeleting('after the move')
  await rename(files, `${files} away`) // so that this start does not finish it
  const core = await open()
  await rm(files, { recursive: true, force: true })
  await rename(`${files} away`, files)
  await accepted(core, 'write_text', { id: anna, text: 'blue coat' })
  await core.close()
  const again = await open()
  const { rows } = await again.snapshot()
  expect(rows.nodes.find(({ id }) => id === anna)!.text).toBe('blue coat')
  expect(await again.missingFiles(film.id)).toHaveLength(1)
  // It can be deleted again, beside the first one in the Trash.
  await rename(join(trash, 'Film'), join(trash, 'Film first'))
  await accepted(again, 'delete_project', { id: film.id })
  expect(await visible(join(trash, 'Film'))).toEqual(['Film.higgsflow'])
})

const complete = async (data: string) => (await backupsIn(data)).filter((name) => name !== 'unfinished')
/** Damages the database and puts the newest backup in its place. */
async function restoreNewest(data: string): Promise<void> {
  await damage(join(data, 'database'))
  await restoreBackup(data, (await problemOf(data)).backup!)
}

it('shows the Results as missing when a backup from before the deletion is restored', async () => {
  const { core, data, files, trash, openAgain } = await macWithTrash()
  const film = await newProject(core, 'Film')
  const anna = await film.add('image', 'Anna', 'red coat')
  await film.picture(anna, 'a.png')
  await core.close()
  const second = await openAgain({ now: () => NOON + HOUR }) // makes the backup
  await expect.poll(() => complete(data)).toHaveLength(2)
  await accepted(second, 'delete_project', { id: film.id })
  await second.close()

  await restoreNewest(data)
  const restored = await openAgain({ now: () => NOON + 2 * HOUR })
  expect(await projectNames(restored)).toEqual(['Example: rainy city', 'Film'])
  expect(await restored.missingFiles(film.id)).toHaveLength(1)
  expect(await restored.folderOf(film.id)).toBeNull()
  // It goes on like any other, without a new file taking the name of the missing one.
  await film.board(restored)
  await accepted(restored, 'add_picture', { nodeId: anna, path: await pictureFile('b.png') })
  expect(await readdir(join(files, 'Film'))).toEqual(['Anna 2.png'])
  expect(await restored.missingFiles(film.id)).toHaveLength(1)
  // The export in the Trash still has everything.
  const { id } = await importedFrom(restored, join(trash, 'Film', 'Film.higgsflow'))
  expect(await restored.missingFiles(id)).toEqual([])
})

it('does not go on with a deletion that was under way when the restored backup was made', async () => {
  let time = NOON
  const mac = await macWithTrash({
    now: () => time,
    freeSpace: whileExporting(async () => {
      time += HOUR
      await accepted(mac.core, 'create_model_group', { name: 'Clips' }) // starts a backup
      await expect.poll(() => complete(mac.data)).toHaveLength(2)
    }),
    moveToTrash: () => Promise.reject(new Error('no')),
  })
  const film = await newProject(mac.core, 'Film')
  await film.picture(await film.add('image', 'Anna'), 'a.png')
  await expect.poll(() => complete(mac.data)).toHaveLength(1)
  expect((await mac.core.run(AGENT, 'delete_project', { id: film.id })).ok).toBe(false)
  await mac.core.close()
  // Now the user saves a file of their own under the name the export had.
  const own = join(mac.files, 'Film', 'Film.higgsflow')
  await writeFile(own, 'mine')

  await restoreNewest(mac.data)
  const restored = await openTestCore(mac.data)
  expect(await projectNames(restored)).toContain('Film')
  expect(await readFile(own, 'utf8')).toBe('mine')
})
