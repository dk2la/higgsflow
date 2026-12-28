import { chmod, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { expect, it, vi } from 'vitest'
import { restoreBackup } from '../../src/core'
import { creditsUsed } from '../../src/shared/runs'
import { damage, HOUR, problemOf } from './backupHelper'
import { importedFrom, macWithTrash, projectNames, visible, whileExporting } from './deleting'
import { accepted, newDataFolder, newProject, NOON, openTestCore, pictureFile, refused, testGenerator, USER } from './helper'
import { prototypeExample, prototypeState, stored } from './prototypeData'

it('moves the folder to the Trash with an export inside, which brings the Project back', async () => {
  const { core, files, trash, openAgain } = await macWithTrash()
  const film = await newProject(core, 'Film')
  const [style, anna] = [await film.add('text', 'Style', 'soft light'), await film.add('image', 'Anna', 'red coat')]
  await film.act('link', { from: style, to: anna })
  await film.picture(anna, 'portrait.png')
  const picture = await readFile(join(files, 'Film', 'Anna.png'))

  await film.act('delete_project', { id: film.id })
  expect(await projectNames(core)).toEqual(['Example: rainy city'])
  expect(await visible(files)).toEqual(['Example rainy city'])
  expect(await visible(join(trash, 'Film'))).toEqual(['Anna.png', 'Film.higgsflow'])
  await core.close()

  const again = await openAgain()
  expect(await projectNames(again)).toEqual(['Example: rainy city'])
  const { nodes, links, results } = await importedFrom(again, join(trash, 'Film', 'Film.higgsflow'))
  expect(nodes.map(({ name, text }) => [name, text])).toEqual([['Style', 'soft light'], ['Anna', 'red coat']])
  expect(links).toHaveLength(1)
  expect(await readFile((await again.fileOf(results[0]!.id))!)).toEqual(picture)
})

it('deletes a Project that never had a file, and brings it back in the same way', async () => {
  const { core, files, trash } = await macWithTrash()
  const film = await newProject(core, 'Film: rain')
  await film.add('text', 'Style', 'soft light')
  await film.act('delete_project', { id: film.id })
  expect(await visible(files)).toEqual(['Example rainy city'])
  expect(await visible(join(trash, 'Film rain'))).toEqual(['Film rain.higgsflow'])
  expect((await importedFrom(core, join(trash, 'Film rain', 'Film rain.higgsflow'))).nodes).toMatchObject([{ name: 'Style', text: 'soft light' }])
})

it('deletes the last Project and goes on, and the example does not come back', async () => {
  const { core, openAgain } = await macWithTrash()
  await core.useProject('example')
  await accepted(core, 'delete_project', { id: 'example' })
  expect(await core.snapshot()).toMatchObject({ rows: { projects: [], nodes: [], links: [], results: [], runs: [], attachedAssets: [] } })
  await core.close()
  const again = await openAgain()
  expect(await again.snapshot()).toMatchObject({ lastProjectId: null, rows: { projects: [] } })
  // Neither does the one of the prototype take its place, unless the user made something of it, and then as a new Project.
  const changed = prototypeExample()
  changed.name = 'My city'
  expect(await again.importPrototype(stored({ ...prototypeState(), projects: [changed] }))).toBeNull()
  const { rows: { projects } } = await again.snapshot()
  expect(projects.map(({ name }) => name)).toEqual(['My city'])
  expect(projects[0]!.id).not.toBe('example')
  await (await newProject(again)).add('text', 'New')
})

it('does not bring back the untouched example of the prototype either', async () => {
  const { core } = await macWithTrash()
  await accepted(core, 'delete_project', { id: 'example' })
  expect(await core.importPrototype(stored(prototypeState()))).toBeNull()
  expect(await projectNames(core)).toEqual([])
})

it('records who deleted what, tells listeners once, and is refused together with others', async () => {
  const { core } = await macWithTrash()
  const film = await newProject(core, 'Film')
  const node = await film.add('text', 'Style')
  const together = await core.runTogether(USER, [{ action: 'rename_project', input: { id: film.id, name: 'x' } }, { action: 'delete_project', input: { id: film.id } }])
  expect(together).toMatchObject({ ok: false, reason: '"delete_project" cannot be sent together with other Actions.' })
  const heard = vi.fn()
  core.onChange(heard)
  await accepted(core, 'delete_project', { id: film.id }, USER)
  expect(heard.mock.calls).toMatchObject([[{ actor: USER, written: [{ table: 'nodes', id: node, row: null }, { table: 'projects', id: film.id, row: null }] }]])
  // What was done in it before stays in the Activity, but nothing of it can be undone.
  expect(await core.activity()).toMatchObject([
    { projectId: film.id, actor: USER, actions: ['delete_project'], summary: 'delete Film', undoable: false },
    { projectId: film.id, actions: ['add_node'] }, { projectId: film.id, actions: ['create_project'] },
  ])
  expect(await core.undo(USER, film.id)).toEqual({ ok: false, reason: 'This Project no longer exists.' })
  expect(await refused(core, 'delete_project', { id: film.id })).toBe('This Project no longer exists.')
})

it('leaves everything as it was when the export or the move to the Trash fails, and says so', async () => {
  let [free, fail] = [1e12, true]
  const mac = await macWithTrash({ freeSpace: async () => free })
  const core = await openTestCore(await newDataFolder(), {
    filesFolder: mac.files, freeSpace: async () => free,
    moveToTrash: async (path) => { if (fail) throw new Error('no'); await mac.moveToTrash(path) },
  })
  await mac.core.close()
  const film = await newProject(core, 'Film')
  await film.picture(await film.add('image', 'Anna'), 'a.png')
  await writeFile(join(mac.files, 'Film', 'Film.higgsflow'), 'mine')
  const empty = await newProject(core, 'Empty')
  const before = await core.snapshot()
  const check = async (id: string, reason: RegExp | string) => {
    expect(await refused(core, 'delete_project', { id })).toMatch(reason)
    expect(await core.snapshot()).toEqual(before)
    expect(await visible(mac.files)).toEqual(['Example rainy city', 'Film'])
    expect(await readdir(join(mac.files, 'Film'))).toEqual(['Anna.png', 'Film.higgsflow'])
    expect(await visible(mac.trash)).toEqual([])
  }
  await check(film.id, 'The folder of "Film" could not be moved to the Trash, so the Project was not deleted.')
  await check(empty.id, 'The folder of "Empty" could not be moved to the Trash, so the Project was not deleted.')
  free = 64 * 1024 * 1024 + 10
  await check(film.id, '"Film" was not deleted, because it could not be saved as a file first. There is not enough space on the disk. Free 1 MB and try again.')
  free = 1e12
  await chmod(join(mac.files, 'Film'), 0o500)
  try {
    await check(film.id, /^"Film" was not deleted, because it could not be saved as a file first\. The Project could not be saved as "Film 2\.higgsflow"\./)
  } finally {
    await chmod(join(mac.files, 'Film'), 0o700)
  }
  // Its folder is still named after what it is called when the first file comes.
  await empty.act('rename_project', { id: empty.id, name: 'Rain' })
  await empty.picture(await empty.add('image', 'Max'), 'm.png')
  expect(await visible(mac.files)).toEqual(['Example rainy city', 'Film', 'Rain'])
  fail = false
  await film.act('delete_project', { id: film.id })
  // The user's own file of that name is not replaced.
  expect(await readdir(join(mac.trash, 'Film'))).toEqual(['Anna.png', 'Film 2.higgsflow', 'Film.higgsflow'])
  expect(await readFile(join(mac.trash, 'Film', 'Film.higgsflow'), 'utf8')).toBe('mine')
})

it('is refused when the core was given no Trash', async () => {
  const core = await openTestCore()
  expect(await refused(core, 'delete_project', { id: 'example' })).toMatch(/could not be moved to the Trash/)
  expect(await core.missingFiles('example')).toEqual([])
})

it('deletes nothing that is not in the export, also when it was changed meanwhile', async () => {
  const fake = testGenerator()
  let during = async (_time: number): Promise<unknown> => undefined
  const { core, files, trash } = await macWithTrash({ generator: fake.generator, freeSpace: whileExporting((time) => during(time)) })
  const film = await newProject(core, 'Film')
  const anna = await film.add('image', 'Anna', 'red coat')
  await film.act('change_variants', { id: anna, variants: 2 })
  await film.generate(anna)
  during = async (time) => {
    if (time === 1) await film.act('write_text', { id: anna, text: 'blue coat' })
    if (time !== 2) return
    await fake.finish('Anna', 'late')
    await expect.poll(async () => (await film.board()).results.length).toBe(1)
  }
  await film.act('delete_project', { id: film.id })
  // Its other Result comes too late, and brings nothing back.
  await fake.finish('Anna', 'too late')
  await vi.waitFor(async () => expect(await readdir(join(files, '.unfinished'))).toEqual([]))
  expect(await visible(files)).toEqual(['Example rainy city'])
  expect(await visible(join(trash, 'Film'))).toEqual(['Anna.png', 'Film.higgsflow'])
  const { nodes, results, runs, jobs } = await importedFrom(core, join(trash, 'Film', 'Film.higgsflow'))
  expect(nodes).toMatchObject([{ text: 'blue coat' }])
  expect(results).toHaveLength(1)
  expect(runs).toMatchObject([{ state: 'interrupted', count: 2 }])
  expect(creditsUsed(runs, jobs)).toBe(4)
})

it('gives up on a Project that does not stop changing', async () => {
  const { core, files, trash } = await macWithTrash({
    freeSpace: whileExporting((time) => accepted(core, 'rename_project', { id: film.id, name: `Film ${time}` })),
  })
  const film = await newProject(core, 'Film')
  await film.picture(await film.add('image', 'Anna'), 'a.png')
  expect(await refused(core, 'delete_project', { id: film.id })).toMatch(/^"Film \d+" was not deleted, because it kept changing meanwhile\./)
  expect(await readdir(join(files, 'Film'))).toEqual(['Anna.png'])
  expect(await visible(trash)).toEqual([])
})

it('deletes a Project once when asked twice', async () => {
  const { core, files, trash } = await macWithTrash()
  const film = await newProject(core, 'Film')
  await film.add('text', 'Style')
  const outcomes = await Promise.all([1, 2].map(() => core.run(USER, 'delete_project', { id: film.id })))
  expect(outcomes.filter(({ ok }) => ok)).toHaveLength(1)
  expect(await visible(files)).toEqual(['Example rainy city'])
  expect(await visible(trash)).toEqual(['Film'])
  expect((await importedFrom(core, join(trash, 'Film', 'Film.higgsflow'))).nodes).toHaveLength(1)
})

it('keeps the Project when the app quits before the export is complete', async () => {
  let closing: Promise<void> | undefined
  const { core, files, trash, openAgain } = await macWithTrash({ freeSpace: whileExporting(async () => { closing = core.close() }) })
  const film = await newProject(core, 'Film')
  await film.picture(await film.add('image', 'Anna'), 'a.png')
  expect((await core.run(USER, 'delete_project', { id: film.id })).ok).toBe(false)
  await closing
  const again = await openAgain({ freeSpace: async () => 1e12 })
  expect(await projectNames(again)).toContain('Film')
  expect(await again.missingFiles(film.id)).toEqual([])
  expect(await readdir(join(files, 'Film'))).toEqual(['Anna.png'])
  expect(await visible(trash)).toEqual([])
})

it('gives the folder name of a deleted Project to no other, so that a restored backup shows no files that are not its own', async () => {
  const { data, files, trash, openAgain, core: first } = await macWithTrash()
  const film = await newProject(first, 'Film')
  const old = await film.picture(await film.add('image', 'Anna'), 'old.png')
  await first.close()
  // Its start makes the backup.
  const second = await openAgain({ now: () => NOON + HOUR })
  await accepted(second, 'delete_project', { id: film.id })
  const next = await newProject(second, 'Film')
  await next.picture(await next.add('image', 'Anna'), 'new.png')
  expect(await visible(files)).toEqual(['Example rainy city', 'Film 2'])
  await second.close()

  await damage(join(data, 'database'))
  await restoreBackup(data, (await problemOf(data)).backup!)
  const core = await openAgain({ now: () => NOON + 2 * HOUR })
  expect(await projectNames(core)).toEqual(['Example: rainy city', 'Film'])
  expect(await core.fileOf(old)).toBeNull()
  expect(await core.missingFiles(film.id)).toMatchObject([{ resultId: old }])
  expect(await readdir(join(files, 'Film 2'))).toEqual(['Anna.png'])
  // Deleting it again works too. The stand-in for the Trash does not take two of the same name.
  await rm(join(trash, 'Film'), { recursive: true })
  await accepted(core, 'delete_project', { id: film.id })
  expect(await projectNames(core)).toEqual(['Example: rainy city'])
})

it('takes no changes and no Results for a Project whose folder is in the Trash when removing it failed, and finishes at the next start', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const fake = testGenerator()
  let isMoved = false
  const { files, trash, moveToTrash, openAgain, core: first } = await macWithTrash()
  await first.close()
  const core = await openAgain({ generator: fake.generator, moveToTrash: async (path) => { await moveToTrash(path); isMoved = true } })
  const film = await newProject(core, 'Film')
  const anna = await film.add('image', 'Anna', 'red coat')
  await film.picture(anna, 'portrait.png')
  await film.generate(anna)
  const real = PGlite.prototype.transaction
  const failing = vi.spyOn(PGlite.prototype, 'transaction').mockImplementation(function (this: PGlite, work) {
    return real.call(this, async (sql) => {
      const done = await work(sql)
      if (!isMoved) return done
      isMoved = false
      throw new Error('could not be committed')
    }) as never
  })
  const REASON = 'The folder of "Film" is in the Trash, but the Project could not be removed. Start HiggsFlow again to finish deleting it.'
  expect(await refused(core, 'delete_project', { id: film.id })).toBe(REASON)
  failing.mockRestore()

  expect(await refused(core, 'write_text', { id: anna, text: 'blue coat' })).toBe(REASON)
  expect(await refused(core, 'add_file', { nodeId: anna, path: await pictureFile('late.png') })).toBe(REASON)
  expect(await refused(core, 'delete_project', { id: film.id })).toBe(REASON)
  expect(await core.undo(USER, film.id)).toMatchObject({ ok: false, reason: REASON })
  expect(await core.conversations.keep({ id: 'talk', projectId: film.id, program: 'claude', session: null }, {
    id: 'm1', text: 'A fox', nodes: [], sentAt: NOON, answer: [], state: 'working', problem: null, until: null, notes: [], startsAnew: false,
  })).toBe(REASON)
  await fake.finish('Anna', 'late')
  await vi.waitFor(async () => expect(await readdir(join(files, '.unfinished'))).toEqual([]))
  expect(await film.results()).toEqual(['portrait.png: kept'])
  expect(await visible(files)).toEqual(['Example rainy city'])
  // Others go on.
  await accepted(core, 'rename_project', { id: 'example', name: 'City' })
  await core.close()

  const again = await openAgain()
  expect(await projectNames(again)).toEqual(['City'])
  expect(await visible(files)).toEqual(['Example rainy city'])
  expect((await importedFrom(again, join(trash, 'Film', 'Film.higgsflow'))).nodes).toMatchObject([{ text: 'red coat' }])
})
