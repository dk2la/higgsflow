import { chmod, mkdir, readdir, readFile, rename, rm, symlink, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import type { Core } from '../../src/core'
import { Files } from '../../src/core/files'
import {
  accepted, AGENT, emptyFolder, ENOUGH, newDataFolder, newProject, openTestCore, pictureFile, PNG, refused, soundFile, testGenerator, USER, videoFile,
} from './helper'

/** A core with its own empty HiggsFlow folder. */
async function openWithFiles(folder?: string, more = {}) {
  const files = join(await emptyFolder(), 'HiggsFlow')
  await mkdir(files)
  const data = folder ?? (await newDataFolder())
  const open = () => openTestCore(data, { filesFolder: files, ...more })
  return { files, open, core: await open() }
}
const fileNames = async (core: Core) => (await core.snapshot()).rows.results.flatMap((result) => (result.projectId === 'example' ? [] : result.file))

it('copies a picture of the user byte for byte, and does not need the original again', async () => {
  const { core, files, open } = await openWithFiles()
  const film = await newProject(core)
  const anna = await film.add('image', 'Anna')
  const bytes = Buffer.concat([PNG, Buffer.from(Array.from({ length: 300_000 }, (_, index) => (index * 7) % 256))])
  const original = await pictureFile('IMG_0042.png', bytes)
  const { id } = await film.act('add_file', { nodeId: anna, path: original })
  await rm(original)
  await core.close()

  const again = await open()
  expect((await film.board(again)).results).toMatchObject([{ id, name: 'IMG_0042.png', file: 'Anna.png', kind: 'image', status: 'kept' }])
  expect(await readFile((await again.fileOf(id))!)).toEqual(bytes)
  expect(await readdir(join(files, 'Film'))).toEqual(['Anna.png'])
  expect((await readdir(files)).filter((name) => !name.startsWith('.'))).toContain('Film')
})

it('copies a video of the user byte for byte, and names it by what it is', async () => {
  const { core, files } = await openWithFiles()
  const film = await newProject(core)
  const clip = await film.add('video', 'Clip')
  // The name says something else.
  for (const [name, original, extension] of [['take.png', 'clip.mp4', 'mp4'], ['take.mp4', 'unplayable.mov', 'mov']] as const) {
    const path = await videoFile(name, original)
    const { id } = await film.act('add_file', { nodeId: clip, path })
    expect((await film.board()).results.at(-1)).toMatchObject({ id, name, nodeId: clip, kind: 'video', status: 'kept', origin: 'file', file: `Clip.${extension}` })
    expect(await readFile((await core.fileOf(id))!)).toEqual(await readFile(path))
  }
  expect((await readdir(join(files, 'Film'))).toSorted()).toEqual(['Clip.mov', 'Clip.mp4'])
})

it('copies a sound of the user byte for byte, and names it by what it is', async () => {
  const { core, files } = await openWithFiles()
  const film = await newProject(core)
  const voice = await film.add('audio', 'Voice')
  const real = await readFile(await soundFile('steps.m4a'))
  const beginning = (...parts: (string | number[])[]) => Buffer.concat([...parts.map((part) => (typeof part === 'string' ? Buffer.from(part, 'latin1') : Buffer.from(part))), Buffer.alloc(40)])
  const sounds: [name: string, content: Buffer, extension: string][] = [
    ['line.mp3', real, 'm4a'], // the name says something else
    ['a.mp3', beginning('ID3', [4, 0, 0]), 'mp3'],
    ['b.mp3', beginning([0xff, 0xfb, 0x50, 0xc4]), 'mp3'],
    ['c.wav', beginning('RIFF', [0x76, 0x13, 8, 0], 'WAVEfmt '), 'wav'],
    ['d.aac', beginning([0xff, 0xf1, 0x50, 0x40]), 'aac'],
    ['e.flac', beginning('fLaC', [0, 0, 0, 0x22]), 'flac'],
    ['f.opus', beginning('OggS', [0, 2], Array(20).fill(0), [1, 0x13], 'OpusHead'), 'ogg'],
    ['g.ogg', beginning('OggS', [0, 2], Array(20).fill(0), [1, 0x1e], '\x01vorbis'), 'ogg'],
    // Recorders of phones do not say in the file that there is only a sound in it.
    ['h.m4a', beginning([0, 0, 0, 0x1c], 'ftypmp42'), 'm4a'],
  ]
  for (const [name, content, extension] of sounds) {
    const { id } = await film.act('add_file', { nodeId: voice, path: await pictureFile(name, Buffer.from(content)) })
    const { file, ...result } = (await film.board()).results.at(-1)!
    expect(result, name).toMatchObject({ id, name, nodeId: voice, kind: 'audio', status: 'kept', origin: 'file' })
    expect(file, name).toMatch(new RegExp(`^Voice( \\d)?\\.${extension}$`))
    expect(await readFile((await core.fileOf(id))!)).toEqual(content)
  }
  expect(await readdir(join(files, 'Film'))).toHaveLength(sounds.length)
})

it('writes generated Results as files, each with an extension that says what it is', async () => {
  const fake = testGenerator()
  const { core, files } = await openWithFiles(undefined, { generator: fake.generator })
  const film = await newProject(core)
  const clip = await film.add('video', 'Clip', 'a')
  await film.act('change_variants', { id: clip, variants: 2 })
  await film.generate(clip)
  await fake.finish('Clip', 'one')
  await fake.finish('Clip', 'two')
  await expect.poll(() => fileNames(core)).toEqual(['Clip.png', 'Clip 2.png'])
  const { results } = await film.board()
  const read = await Promise.all(results.map(async ({ id }) => readFile((await core.fileOf(id))!, 'utf8')))
  expect(read.toSorted()).toEqual(['one', 'two'])
  expect(await readdir(join(files, '.unfinished'))).toEqual([])
})

it('gives Nodes and Projects of the same name files of their own, also when they differ only in case', async () => {
  const { core, files } = await openWithFiles()
  await mkdir(join(files, 'Film')) // made by the user
  const [one, two] = [await newProject(core), await newProject(core, 'film')]
  for (const project of [one, two]) {
    for (const name of ['Anna', 'anna', 'Anna']) await project.picture(await project.add('image', name), 'a.png')
  }
  expect((await readdir(files)).filter((name) => /film/i.test(name)).toSorted()).toEqual(['Film', 'Film 2', 'film 3'])
  expect((await readdir(join(files, 'Film 2'))).toSorted()).toEqual(['Anna 3.png', 'Anna.png', 'anna 2.png'])
  expect(await readdir(join(files, 'Film'))).toEqual([])
})

it('makes readable names out of ones that files cannot have', async () => {
  const { core, files } = await openWithFiles()
  const film = await newProject(core, '../Rain: the/end?')
  for (const name of ['../../Anna', 'a/b\\c:d\n*', '...', '', '雨 😀'.repeat(200), 'CON.']) {
    await film.picture(await film.add('image', name), 'x.png')
  }
  expect((await readdir(files)).filter((name) => !name.startsWith('.') && !name.startsWith('Example'))).toEqual(['Rain the end'])
  const names = await fileNames(core)
  expect([names[0], names[1], names[2], names[3], names[5]]).toEqual(['Anna.png', 'a b c d.png', 'Image.png', 'Image 2.png', 'CON.png'])
  expect(names[4]).toMatch(/^雨 😀雨 .*\.png$/u)
  expect((await readdir(join(files, 'Rain the end'))).length).toBe(6)
  // An empty name, and one that Finder would take for a program.
  const [unnamed, program] = [await newProject(core, ''), await newProject(core, 'Movie.app')]
  for (const project of [unnamed, program]) await project.picture(await project.add('image', 'Anna'), 'x.png')
  expect(await readdir(files)).toEqual(expect.arrayContaining(['Untitled project', 'Movie app']))
})

it('leaves the folder of a renamed Project where it is', async () => {
  const { core, files, open } = await openWithFiles()
  const film = await newProject(core)
  const anna = await film.add('image', 'Anna')
  const first = await film.picture(anna, 'a.png')
  await film.act('rename_project', { id: film.id, name: 'Rain' })
  await core.close()
  const again = await open()
  await accepted(again, 'add_file', { nodeId: anna, path: await pictureFile('b.png') })
  expect((await readdir(join(files, 'Film'))).toSorted()).toEqual(['Anna 2.png', 'Anna.png'])
  expect(await readdir(files)).not.toContain('Rain')
  expect(await again.fileOf(first)).toMatch(/Film\/Anna\.png$/)
  expect(await again.folderOf(film.id)).toMatch(/HiggsFlow\/Film$/)
})

it('has no folder for a Project without files', async () => {
  const { core, files } = await openWithFiles()
  const film = await newProject(core)
  expect(await core.folderOf(film.id)).toBeNull()
  expect(await core.folderOf('gone')).toBeNull()
  expect(await readdir(files)).not.toContain('Film')
})

it('keeps the file of a Result in the Trash and of a deleted Node', async () => {
  const { core } = await openWithFiles()
  const film = await newProject(core)
  const anna = await film.add('image', 'Anna')
  const id = await film.picture(anna, 'a.png')
  await film.act('trash_result', { id })
  expect(await core.fileOf(id)).not.toBeNull()
  await film.act('restore_result', { id })
  await film.act('delete_nodes', { ids: [anna] })
  expect(await film.results()).toEqual(['a.png: trashed'])
  expect(await readFile((await core.fileOf(id))!)).toEqual(await readFile(await pictureFile('a.png')))
})

it('says which files are missing, on the Result and when a Node needs one, until they are back', async () => {
  const fake = testGenerator()
  const { core, files } = await openWithFiles(undefined, { generator: fake.generator })
  const film = await newProject(core)
  const [anna, scene] = [await film.add('image', 'Anna'), await film.add('video', 'Scene', 'rain')]
  const portrait = await film.picture(anna, 'portrait.png')
  await film.act('link', { from: anna, to: scene, port: 'image_references' })
  const pose = await film.picture(scene, 'pose.png', 'image_references')
  expect(await core.missingFiles(film.id)).toEqual([])

  const at = (name: string) => join(files, 'Film', name)
  await rename(at('Anna.png'), at('elsewhere.png'))
  expect(await core.missingFiles(film.id)).toEqual([{ resultId: portrait, files: ['Anna.png'] }])
  expect(await core.fileOf(portrait)).toBeNull()
  expect(await core.run(USER, 'generate', { id: scene, credits: ENOUGH })).toMatchObject({
    ok: false, reasons: ['The file "Anna.png" is missing from the folder of this Project. Put it back, or use another Asset.'],
  })
  // A new file does not take the place of the missing one.
  await film.picture(anna, 'other.png')
  expect(await core.missingFiles(film.id)).toEqual([{ resultId: portrait, files: ['Anna.png'] }])
  expect(await readdir(join(files, 'Film'))).toContain('Anna 2.png')

  await rename(at('elsewhere.png'), at('Anna.png'))
  expect(await core.missingFiles(film.id)).toEqual([])
  await film.generate(scene)
  // Until it is sent, it needs them.
  await expect.poll(() => fake.sent).toHaveLength(1)
  await rm(join(files, 'Film'), { recursive: true })
  expect(await core.missingFiles(film.id)).toHaveLength(3)
  expect(await core.folderOf(film.id)).toBeNull()
  expect(await core.fileOf(pose)).toBeNull()
  // The next file makes the folder again.
  await fake.finish('Scene')
  await expect.poll(() => core.folderOf(film.id)).toMatch(/Film$/)
})

it('gives no file that lies outside the Project\'s folder, and none that no Result has', async () => {
  const { core, files } = await openWithFiles()
  const film = await newProject(core)
  const id = await film.picture(await film.add('image', 'Anna'), 'a.png')
  const other = await newProject(core, 'Other')
  await other.picture(await other.add('image', 'Max'), 'b.png')
  const file = join(files, 'Film', 'Anna.png')
  for (const target of [await pictureFile('secret.png'), join(files, 'Other', 'Max.png'), join(files, 'Film')]) {
    await unlink(file)
    await symlink(target, file)
    expect(await core.fileOf(id)).toBeNull()
  }
  await writeFile(join(files, 'Film', 'notes.txt'), 'mine')
  for (const asked of ['notes.txt', 'Film/notes.txt', '../Film/Anna.png', join(files, 'Film', 'notes.txt'), '', film.id]) {
    expect(await core.fileOf(asked)).toBeNull()
  }
})

it('asks for room on the disk before it copies a file, and copies nothing once it is stopped', async () => {
  const files = join(await emptyFolder(), 'HiggsFlow')
  let free = 1e12
  const core = await openTestCore(undefined, { filesFolder: files, freeSpace: async (path) => (path === files ? free : 1e12) })
  const film = await newProject(core)
  const nodeId = await film.add('3d', 'Robot')
  // Several files that belong together, which are counted together.
  const folder = await emptyFolder()
  await writeFile(join(folder, 'robot.obj'), 'mtllib robot.mtl\nv 0 0 0\n')
  await writeFile(join(folder, 'robot.mtl'), Buffer.alloc(3_000_000, '#'))
  const path = join(folder, 'robot.obj')
  free = 65 * 1024 * 1024
  expect(await refused(core, 'add_file', { nodeId, path })).toBe('There is not enough space on the disk. Free 2 MB and try again.')
  expect(await refused(core, 'add_file', { nodeId: await film.add('video', 'Clip'), path: await largeVideo() })).toMatch(/^There is not enough space on the disk\./)
  expect(await readdir(join(files, '.unfinished')).catch(() => [])).toEqual([])
  free = 1e12
  await film.act('add_file', { nodeId, path })

  const stopped = new Files(files, { fetch, freeSpaceAt: async () => 1e12 }).stageFile(await pictureFile('large.png'), AbortSignal.abort())
  await expect(stopped).rejects.toThrow()
  expect(await readdir(join(files, '.unfinished')).catch(() => [])).toEqual([])
})

/** All of it is there, but nobody can play it. */
async function largeVideo(): Promise<string> {
  const part = (name: string, bytes: number) => { const all = Buffer.alloc(8 + bytes); all.writeUInt32BE(all.length); all.write(name, 4); return all }
  return pictureFile('large.mp4', Buffer.concat([Buffer.from([0, 0, 0, 12]), Buffer.from('ftypisom'), part('moov', 10), part('mdat', 2_000_000)]))
}

it('refuses a video that was cut short, whoever adds it', async () => {
  const { core, files } = await openWithFiles()
  const film = await newProject(core)
  const nodeId = await film.add('video', 'Clip')
  const whole = await readFile(await videoFile('clip.mp4'))
  const streamed = await readFile(await videoFile('streamed.webm', 'streamed.webm'))
  const beginning = await readFile(await videoFile('later.mp4', 'beginsLater.mp4'))
  for (const [name, content] of [['half.mp4', whole.subarray(0, whole.length / 2)], ['later.mp4', beginning.subarray(0, beginning.length - 1)]] as const) {
    const path = await pictureFile(name, content)
    for (const actor of [USER, AGENT]) {
      expect(await core.run(actor, 'add_file', { nodeId, path }), name).toMatchObject({ ok: false, reason: `"${name}" is damaged: its end is missing.` })
    }
  }
  expect(await readdir(join(files, '.unfinished')).catch(() => [])).toEqual([])
  // One that never said how long it is, and one with a remark of some program behind it.
  await film.act('add_file', { nodeId, path: await pictureFile('streamed.webm', streamed) })
  await film.act('add_file', { nodeId, path: await pictureFile('song.mp4', Buffer.concat([whole, Buffer.from('TAGA song of the rain')])) })
  expect(await fileNames(core)).toEqual(['Clip.webm', 'Clip.mp4'])
})

it('leaves no file and no folder behind when a picture is refused', async () => {
  const { core, files } = await openWithFiles()
  const film = await newProject(core)
  const scene = await film.add('video', 'Scene')
  const path = await pictureFile('a.png')
  expect(await refused(core, 'add_file', { nodeId: scene, path })).toMatch(/cannot hold a picture/)
  const outcome = await core.runTogether(USER, [
    { action: 'add_file', input: { nodeId: scene, path, port: 'start_image' } },
    { action: 'keep_result', input: { id: 'gone' } },
  ])
  expect(outcome.ok).toBe(false)
  expect(await readdir(files)).not.toContain('Film')
  expect(await readdir(join(files, '.unfinished'))).toEqual([])
  expect(await core.folderOf(film.id)).toBeNull()
})

it('says so when a file cannot be written, and changes nothing', async () => {
  const { core, files } = await openWithFiles()
  const film = await newProject(core)
  const anna = await film.add('image', 'Anna')
  await chmod(files, 0o500)
  try {
    expect(await refused(core, 'add_file', { nodeId: anna, path: await pictureFile('a.png') })).toBe(
      'The file could not be saved in the HiggsFlow folder. Check that the folder can be written to, and try again.',
    )
  } finally {
    await chmod(files, 0o700)
  }
  expect(await film.results()).toEqual([])
})
