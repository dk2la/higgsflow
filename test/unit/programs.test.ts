import { execFile } from 'node:child_process'
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { promisify } from 'node:util'
import { expect, it, onTestFinished } from 'vitest'
import { higgsfieldCli } from '../../src/main/higgsfield'
import { findPrograms, type PlacesToLook } from '../../src/main/programs'

/** A Mac made for the test: folders for programs, one for apps, and a shell that notes when it is asked. */
async function newMac() {
  const root = await mkdtemp(join(tmpdir(), 'higgsflow-programs-'))
  onTestFinished(() => rm(root, { recursive: true, force: true }))
  const at = (...names: string[]) => join(root, ...names)
  const program = async (path: string, script = '#!/bin/sh\n') => {
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, script)
    await chmod(path, 0o755)
    return path
  }
  /** Its start files do `atStart`, and leave the user with these folders. */
  const shell = (folders: string[], atStart = '') => program(at('shell'), [
    '#!/bin/sh', `echo asked >> '${at('asked')}'`, atStart, `PATH='${folders.join(':')}'`, 'export PATH', '/bin/sh -c "$2"',
  ].join('\n'))
  const timesAsked = async () => (await readFile(at('asked'), 'utf8').catch(() => '')).split('\n').length - 1
  const start = (places: Partial<PlacesToLook> = {}) =>
    findPrograms(at('programs.json'), { folders: [at('usual')], apps: [at('Applications')], shell: null, spotlight: null, ...places })
  return { at, program, shell, timesAsked, start }
}

const isRunning = (pid: number) => {
  try {
    return process.kill(pid, 0)
  } catch {
    return false
  }
}

it('finds a program in the usual folders, without asking the shell', async () => {
  const mac = await newMac()
  const path = await mac.program(mac.at('second', 'claude'))
  const programs = mac.start({ folders: [mac.at('first'), mac.at('second')], shell: await mac.shell([]) })
  expect(await programs.find('claude')).toEqual({ path, chosen: null })
  expect(await mac.timesAsked()).toBe(0)
})

it('asks the shell once for the folders it does not know, whatever else the shell says', async () => {
  const mac = await newMac()
  const claude = await mac.program(mac.at('node', 'bin', 'claude'))
  const programs = mac.start({ shell: await mac.shell(['relative', mac.at('nothing'), mac.at('node', 'bin')], 'echo "Welcome back!"') })
  const found = await Promise.all([programs.find('claude'), programs.find('codex'), programs.find('higgsfield')])
  expect(found.map(({ path }) => path)).toEqual([claude, null, null])
  // Installed while the app is open.
  const codex = await mac.program(mac.at('node', 'bin', 'codex'))
  expect((await programs.find('codex')).path).toBe(codex)
  await rm(claude)
  expect((await programs.find('claude')).path).toBeNull()
  expect(await mac.timesAsked()).toBe(1)
})

it('gives up on a shell that hangs, with everything it started', async () => {
  const mac = await newMac()
  // An interactive shell ignores being asked to end, and what it started holds its output open.
  const hanging = await mac.shell([], `trap '' TERM; (sleep 60) & echo $! > '${mac.at('started')}'; sleep 60`)
  const programs = mac.start({ shell: hanging, shellTimeLimit: 300 })
  const began = Date.now()
  expect(await Promise.all([programs.find('claude'), programs.find('codex')])).toEqual(Array(2).fill({ path: null, chosen: null }))
  expect(Date.now() - began).toBeLessThan(10_000)
  expect(await mac.timesAsked()).toBe(1)
  const started = Number(await readFile(mac.at('started'), 'utf8'))
  await expect.poll(() => isRunning(started)).toBe(false)
})

it('does not wait for what a start file left running, and does without a shell that fails or never stops talking', async () => {
  const mac = await newMac()
  const claude = await mac.program(mac.at('bin', 'claude'))
  const leaves = mac.start({ shell: await mac.shell([mac.at('bin')], 'sleep 40 &'), shellTimeLimit: 50_000 })
  const began = Date.now()
  expect((await leaves.find('claude')).path).toBe(claude)
  expect(Date.now() - began).toBeLessThan(30_000)
  for (const shell of [mac.at('none'), await mac.shell([], 'exit 1'), await mac.shell([], 'exec yes')]) {
    expect((await mac.start({ shell }).find('claude')).path).toBeNull()
  }
})

it('finds Blender among the apps, or else where the Mac knows it', async () => {
  const mac = await newMac()
  const elsewhere = mac.at('Downloads', 'Blender 5.app')
  await mac.program(join(elsewhere, 'Contents', 'MacOS', 'Blender'))
  // One in the Trash is of no use, and neither is one that is gone.
  const trashed = mac.at('.Trash', 'Blender.app')
  await mac.program(join(trashed, 'Contents', 'MacOS', 'Blender'))
  const spotlight = await mac.program(mac.at('mdfind'), `#!/bin/sh\necho "$@" > '${mac.at('looked for')}'\nprintf '%s\\n' '${trashed}' '${mac.at('gone', 'Blender.app')}' '${elsewhere}'\n`)
  const programs = mac.start({ spotlight, shell: await mac.shell([]) })
  expect((await programs.find('blender')).path).toBe(elsewhere)
  expect(await readFile(mac.at('looked for'), 'utf8')).toBe("kMDItemCFBundleIdentifier == 'org.blenderfoundation.blender'\n")
  expect((await mac.start({ spotlight: mac.at('none') }).find('blender')).path).toBeNull()

  // Anybody can call an app Blender. It is not started where others can write, unless the user chooses it.
  for (const open of [mac.at('Downloads'), elsewhere, join(elsewhere, 'Contents', 'MacOS'), join(elsewhere, 'Contents', 'MacOS', 'Blender')]) {
    await chmod(open, 0o777)
    expect((await programs.find('blender')).path, open).toBeNull()
    await chmod(open, 0o755)
    expect((await programs.find('blender')).path, open).toBe(elsewhere)
  }
  await chmod(mac.at('Downloads'), 0o777)
  await programs.choose('blender', elsewhere)
  expect((await programs.find('blender')).path).toBe(elsewhere)
  await programs.choose('blender', null)

  await mac.program(mac.at('Applications', 'Blender.app', 'Contents', 'MacOS', 'Blender'))
  expect((await programs.find('blender')).path).toBe(mac.at('Applications', 'Blender.app'))
  expect(await mac.timesAsked()).toBe(0)
})

it('remembers the place the user chose, and says when nothing is there any more', async () => {
  const mac = await newMac()
  const usual = await mac.program(mac.at('usual', 'claude'))
  const mine = await mac.program(mac.at('My tools', 'claude-2'))
  await mac.start().choose('claude', mine)
  // After a restart.
  const programs = mac.start({ shell: await mac.shell([]) })
  expect(await programs.find('claude')).toEqual({ path: mine, chosen: mine })
  expect(await programs.gone()).toEqual([])

  // Another one is not started in its place, because the user did not choose that.
  await rm(mine)
  expect(await programs.find('claude')).toEqual({ path: null, chosen: mine })
  const sentence = `Claude Code is no longer at ${mine}. Choose it again under "Installed programs" in the command menu (⌘K).`
  expect(await programs.gone()).toEqual([sentence])
  await expect(programs.toStart('claude')).rejects.toThrow(sentence)
  expect(await mac.timesAsked()).toBe(0)

  // It may only have been moved for a while.
  await mac.program(mine)
  expect((await programs.find('claude')).path).toBe(mine)
  await programs.choose('claude', null)
  expect(await mac.start().find('claude')).toEqual({ path: usual, chosen: null })
})

it('takes only something it can start', async () => {
  const mac = await newMac()
  const programs = mac.start()
  await writeFile(mac.at('notes.txt'), 'claude')
  await mkdir(mac.at('Claude.app'))
  for (const [id, name] of [['claude', 'notes.txt'], ['claude', 'Claude.app'], ['blender', 'Claude.app'], ['codex', 'gone']] as const) {
    await expect(programs.choose(id, mac.at(name))).rejects.toThrow(`"${name}" is not a program that can be started, so nothing was changed.`)
  }
  expect((await programs.find('claude')).chosen).toBeNull()
  const blender = mac.at('Tools', 'Blender 4.app')
  await mac.program(join(blender, 'Contents', 'MacOS', 'Blender'))
  await programs.choose('blender', blender)
  expect(await programs.find('blender')).toEqual({ path: blender, chosen: blender })
})

it('looks by itself when what it remembered cannot be read', async () => {
  const mac = await newMac()
  const claude = await mac.program(mac.at('usual', 'claude'))
  for (const content of ['{"claude": "/some', '[]', 'null', '{"claude": 3, "codex": "relative"}']) {
    await writeFile(mac.at('programs.json'), content)
    expect(await mac.start().find('claude')).toEqual({ path: claude, chosen: null })
    expect((await mac.start().find('codex')).chosen).toBeNull()
  }
  await mac.start().choose('claude', claude)
  expect((await mac.start().find('claude')).chosen).toBe(claude)
})

it('starts a script with the programs it needs, wherever the shell finds them', async () => {
  const mac = await newMac()
  // As npm installs them: read by Node.js, which came with a version manager.
  await mac.program(mac.at('versions', 'reader'), '#!/bin/sh\necho "read $(basename "$1")"\n')
  await mac.program(mac.at('usual', 'codex'), '#!/usr/bin/env reader\n')
  const programs = mac.start({ shell: await mac.shell([mac.at('versions')]) })
  const { file, env } = await programs.toStart('codex')
  expect((await promisify(execFile)(file, [], { env })).stdout).toBe('read codex\n')
  await programs.toStart('codex')
  expect(await mac.timesAsked()).toBe(1)
})

it('starts any other program without asking the shell, and says when there is none', async () => {
  const mac = await newMac()
  const blender = await mac.program(mac.at('Applications', 'Blender.app', 'Contents', 'MacOS', 'Blender'), 'not a script')
  const higgsfield = await mac.program(mac.at('second', 'higgsfield'), 'not a script')
  const programs = mac.start({ folders: [mac.at('first'), mac.at('second')], shell: await mac.shell([]) })
  expect((await programs.toStart('blender')).file).toBe(blender)
  const { file, env } = await programs.toStart('higgsfield')
  expect(file).toBe(higgsfield)
  expect(env.PATH!.split(':').slice(0, 2)).toEqual([mac.at('second'), mac.at('first')])
  expect(await mac.timesAsked()).toBe(0)
  await expect(programs.toStart('codex')).rejects.toThrow('Codex was not found on this Mac.')
})

it('asks the shell again when the user wants it to look again', async () => {
  const mac = await newMac()
  const codex = await mac.program(mac.at('new', 'codex'))
  const programs = mac.start({ shell: await mac.shell([]) })
  expect((await programs.find('codex')).path).toBeNull()
  // The installer added its folder to a start file.
  await mac.shell([mac.at('new')])
  expect((await programs.find('codex')).path).toBeNull()
  programs.lookAgain()
  expect((await programs.find('codex')).path).toBe(codex)
  expect(await mac.timesAsked()).toBe(2)
})

it('puts what the user chose above a search that is still going on, and keeps two choices made at once', async () => {
  const mac = await newMac()
  const codex = await mac.program(mac.at('My tools', 'codex'))
  const claude = await mac.program(mac.at('My tools', 'claude'))
  const programs = mac.start({ shell: await mac.shell([], 'sleep 1') })
  const searching = programs.find('codex')
  await Promise.all([programs.choose('codex', codex), programs.choose('claude', claude)])
  expect(await searching).toEqual({ path: codex, chosen: codex })
  expect((await mac.start().find('codex')).chosen).toBe(codex)
  expect((await mac.start().find('claude')).chosen).toBe(claude)
})

it('reads the Models from a CLI that only the shell knows', async () => {
  const mac = await newMac()
  await mac.program(mac.at('versions', 'higgsfield'), `#!/bin/sh\n[ "$*" = "model list --json" ] && echo '[{"job_type":"kling","display_name":"Kling","type":"video","params":[]}]'\n`)
  const higgsfield = higgsfieldCli(mac.start({ shell: await mac.shell([mac.at('versions')]) }))
  expect(await higgsfield.listModels()).toEqual([{ id: 'kling', name: 'Kling', kind: 'video' }])
  await expect(higgsfieldCli(mac.start()).listModels()).rejects.toThrow('Higgsfield’s CLI was not found on this Mac.')
})
