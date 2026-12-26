import { cp, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { importedFrom, macWithTrash, projectNames, visible, whileExporting } from './deleting'
import { accepted, AGENT, emptyFolder, newProject, openTestCore } from './helper'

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
