import { copyFile, cp, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { afterAll, beforeAll, expect, inject, onTestFinished } from 'vitest'
import { openCore, type Core, type CoreOptions, type Generator, type Made, type NamedFile, type Order, type Pictures, type RecentJobs } from '../../src/core'
import { boardOf } from '../../src/shared/boardOf'
import type { ActionInputs } from '../../src/core/actions'
import type { Actor } from '../../src/shared/changes'
import type { Price } from '../../src/shared/credits'
import type { Kind, MediaKind } from '../../src/shared/types'
import type { PictureSize, View3d } from '../../src/shared/view3d'

export const USER: Actor = { kind: 'user' }
export const AGENT = { kind: 'agent', name: 'Claude Code' } satisfies Actor
export const CODEX = { kind: 'agent', name: 'Codex' } satisfies Actor
/** What an Agent hears that the user stopped. */
export const STOPPED = 'The user stopped you in HiggsFlow, so nothing you ask for is done. Do not try again or look for another way: tell them so, and wait until they say that you may go on.'
export const NOON = Date.UTC(2026, 11, 26, 12)

/** It is removed when the test ends. */
export async function emptyFolder(): Promise<string> {
  const folder = await mkdtemp(join(tmpdir(), 'higgsflow-core-'))
  // A stand-in that is just being ended may still write something there.
  onTestFinished(() => rm(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }))
  return folder
}

/** A data folder as it is after the first start, without backups. It is removed when the test ends. */
export async function newDataFolder(): Promise<string> {
  const folder = await emptyFolder()
  await cp(inject('template'), folder, { recursive: true, filter: (path) => basename(path) !== 'backups' })
  return folder
}

/** What every PNG file starts with. */
export const PNG = Buffer.from('89504e470d0a1a0a', 'hex')
/** A picture somewhere on the user's disk. Its content is its name unless given. Returns its path. */
export async function pictureFile(name: string, content: Uint8Array = Buffer.concat([PNG, Buffer.from(name)])): Promise<string> {
  const path = join(await emptyFolder(), name)
  await writeFile(path, content)
  return path
}

/** A real video somewhere on the user's disk, a copy of one in `test/media`. Returns its path. */
export async function videoFile(name: string, original = 'clip.mp4'): Promise<string> {
  const path = join(await emptyFolder(), name)
  await copyFile(join(import.meta.dirname, '..', 'media', original), path)
  return path
}

/** The same for a sound. */
export const soundFile = (name: string): Promise<string> => videoFile(name, 'steps.m4a')

/** A 3D file that is nothing but its beginning, which says that this is all of it. */
export const GLB = Buffer.concat([Buffer.from('glTF'), Buffer.from(new Uint32Array([2, 12]).buffer)])

/** What `testPictures` draws. */
export const DRAWN = Buffer.concat([PNG, Buffer.from('drawn')])
/**
 * Stands in for the window: videos of six seconds with 25 frames in each, which all look the same, and so does every view of a 3D
 * model. Remembers what it was asked for.
 */
export function testPictures() {
  const asked: { resultId: string; moments?: number[]; views?: View3d[]; size?: PictureSize }[] = []
  const pictures: Pictures = {
    async ofVideo(resultId, moments) {
      asked.push({ resultId, moments })
      return moments.map((moment) => ({ moment: Math.floor(Math.min(moment, 5.96) * 25) / 25, picture: DRAWN }))
    },
    async of3d(resultId, views, size) {
      asked.push({ resultId, views, size })
      return views.map(() => DRAWN)
    },
  }
  return { asked, pictures }
}

/** Opens a core on a real database. Give the folder of an earlier one to test what is there after a restart. */
export async function openTestCore(folder?: string, options: CoreOptions = {}): Promise<Core> {
  const core = await openCore(folder ?? (await newDataFolder()), { now: () => NOON, ...options })
  onTestFinished(() => core.close())
  return core
}

/** One core for all tests of a file, because opening one is slow. For tests that change nothing in it, or only Projects of their own. */
export function sharedCore(options: CoreOptions = {}): () => Core {
  let core: Core
  let folder: string
  beforeAll(async () => {
    folder = await mkdtemp(join(tmpdir(), 'higgsflow-core-'))
    await cp(inject('template'), folder, { recursive: true })
    core = await openCore(folder, options)
  })
  afterAll(async () => {
    await core?.close()
    await rm(folder, { recursive: true, force: true })
  })
  return () => core
}

/** Runs an Action that must be accepted, and gives what it returned. */
export async function accepted<Result = unknown>(core: Core, action: string, input: unknown, actor = USER): Promise<Result> {
  const outcome = await core.run(actor, action, input)
  if (!outcome.ok) throw new Error(`"${action}" was refused: ${outcome.reason}`)
  return outcome.result as Result
}

/** Runs an Action that must be refused, and gives the sentence the user sees. */
export async function refused(core: Core, action: string, input: unknown): Promise<string> {
  const outcome = await core.run(USER, action, input)
  if (outcome.ok) throw new Error(`"${action}" was accepted`)
  return outcome.reason
}

/** The Credits of a Run that nobody minds: more than any Run of these tests takes. */
export const ENOUGH = 100

/** Higgsfield in the hands of the test: it takes every Job, and waits until the test hands out Results. A Result costs 2 Credits. */
export function testGenerator() {
  const waiting: { order: Order; resolve: (made: Made) => void; reject: (error: Error) => void }[] = []
  const asked: Order[] = []
  const sent: Order[] = []
  const sentFiles: Record<string, string>[] = []
  const uploaded: string[] = []
  const followed: { job: string; name: string }[] = []
  const answers = {
    price: async (_order: Order): Promise<Price> => ({ credits: 2 }),
    /** The Credits left. Enough for everybody, unless a test says otherwise. */
    left: async (): Promise<number | null> => 1_000_000,
    /** Gives Higgsfield's id for the Job. */
    send: async (_order: Order, _files: Record<string, string>): Promise<string> => `job-${sent.length}`,
    /** Gives Higgsfield's id for the file. */
    upload: async (_path: string, _signal: AbortSignal): Promise<string> => `upload-${uploaded.length}`,
    /** Where the 3D model of a Job is now. */
    address: async (job: string): Promise<string> => `https://example.com/${job}.glb`,
    /** Which one pays. */
    workspace: async (): Promise<string> => 'studio',
    /** The newest Jobs of the user. None, unless a test says otherwise. */
    recent: async (_kind: MediaKind): Promise<RecentJobs> => ({ jobs: [], isAll: true }),
  }
  const generator: Generator = {
    price: (order) => { asked.push(order); return answers.price(order) },
    creditsLeft: () => answers.left(),
    recent: (kind) => answers.recent(kind),
    workspace: () => answers.workspace(),
    async upload(path, signal) { uploaded.push(path); return { id: await answers.upload(path, signal) } },
    addressOf: (job) => answers.address(job),
    async send(order, files) {
      sent.push(order)
      const ids = Object.fromEntries([...files].map(([resultId, { id, address }]) => [resultId, address ?? id]))
      sentFiles.push(ids)
      return { id: await answers.send(order, ids) }
    },
    follow: (job, order) => new Promise((resolve, reject) => {
      followed.push({ job, name: order.name })
      waiting.push({ order, resolve, reject })
    }),
  }
  /** Whoever pressed Generate is told before the Jobs are sent, so this waits for them. */
  const next = async (name: string) => {
    const find = () => waiting.findIndex(({ order }) => order.name === name)
    await expect.poll(find, { message: `Nothing is being generated for ${name}` }).toBeGreaterThanOrEqual(0)
    return waiting.splice(find(), 1)[0]!
  }
  return {
    generator,
    /** What it answers. A test may put something else here. */
    answers,
    /** Everything whose price was asked for. */
    asked,
    /** Every Job that was sent, whatever became of it. */
    sent,
    /** For each of them what Higgsfield is told of the files it needed, by the Result: the id, or the address of a 3D model. */
    sentFiles,
    /** The path of every file that was uploaded, as often as it was. */
    uploaded,
    /** Every time somebody began to wait for a Job. */
    followed,
    /** Finishes the oldest Result a Node of this name waits for. The file holds this text, unless several are given. */
    finish: async (name: string, made: string | NamedFile[] = 'picture', type = 'image/png') =>
      (await next(name)).resolve({ src: typeof made === 'string' ? `data:${type},${made}` : made, seed: 7 }),
    /** The same for a file on the web. */
    finishAt: async (name: string, address: string) => (await next(name)).resolve({ src: address, seed: 0 }),
    fail: async (name: string, reason = new Error('no')) => (await next(name)).reject(reason),
  }
}

export const newProject = async (core: Core, name = 'Film') => projectOf(core, (await accepted<{ id: string }>(core, 'create_project', { name })).id)

/** A Project with short ways to do things in it and to look at it. */
export function projectOf(core: Core, id: string) {
  const act = <Name extends keyof ActionInputs>(action: Name, input: ActionInputs[Name]) => accepted<{ id: string }>(core, action, input)
  return {
    id,
    act,
    /** Adds a Node, by default for a Model that takes references and frames. Returns its id. */
    async add(kind: Kind, nodeName: string, text = '', modelId?: string): Promise<string> {
      const node = await act('add_node', { projectId: id, kind, name: nodeName, x: 0, y: 0 })
      if (text) await act('write_text', { id: node.id, text })
      if (modelId) await act('choose_model', { id: node.id, modelId })
      return node.id
    },
    /** Adds a picture as an Asset of an Image Node. Returns its id. */
    picture: async (nodeId: string, file: string, port?: string) =>
      (await act('add_file', { nodeId, path: await pictureFile(file), port })).id,
    board: async (from = core) => boardOf((await from.snapshot()).rows, id),
    /** Presses Generate, by default whatever it takes. */
    generate: (nodeId: string, credits = ENOUGH) => act('generate', { id: nodeId, credits }),
    async node(nodeId: string) { return (await this.board()).nodes.find((node) => node.id === nodeId)! },
    /** Every Link as "from > port of to". */
    async links(from = core) {
      const { nodes, links } = await this.board(from)
      const nameOf = (nodeId: string) => nodes.find((node) => node.id === nodeId)!.name
      return links.map((link) => `${nameOf(link.from)} > ${link.port} of ${nameOf(link.to)}`)
    },
    /** Every Result as "name: status". */
    results: async (from = core) => boardOf((await from.snapshot()).rows, id).results.map((result) => `${result.name}: ${result.status}`),
  }
}
