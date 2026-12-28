import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { rename, rm, stat } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join } from 'node:path'
import type { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { Transaction } from '@electric-sql/pglite'
import * as yauzl from 'yauzl'
import * as yazl from 'yazl'
import { z } from 'zod'
import { LONGEST_TEXT, tooLong } from '../shared/board'
import type { JobState, Rows } from '../shared/changes'
import { noteError } from '../shared/errorNotes'
import { UNTITLED } from '../shared/names'
import { alike } from '../shared/parts'
import { isPortName, placeInPort } from '../shared/ports'
import { RESULT_ACTIONS } from '../shared/resultRuns'
import { missingResults } from '../shared/runs'
import { KINDS } from '../shared/types'
import type { View3d } from '../shared/view3d'
import { contentOfEntry, isNormalFile } from './archive'
import { needRoom } from './diskSpace'
import { folderOf, isMediaFile, safeName, unfinishedExport, type Files } from './files'
import { wasPractice } from './practice'
import { diskIsFull, Refusal } from './refusal'
import type { RowStore } from './rows'

/**
 * A Project file: a ZIP archive with `project.json` and the files of its Results under `media/`, where they are named and in
 * folders as in the Project's folder.
 *
 * Nothing in it is compressed. Pictures and videos would not get smaller, and so a file can never hold more than its own size.
 *
 * Whoever changes what is in it raises the version and goes on reading the older ones. In every version `project.json` stays
 * uncompressed and starts with the same two fields, so that an app that is too old can say so.
 */
const FORMAT = 'higgsflow-project'
/**
 * 2: Jobs, and what is practice. 3: Links and Assets can be in the Ports `video`, `input_video`, `character_images` and
 * `location_image`. 4: a Result can have several files. 5: a Node has a voice. 6: which Result another one was made out of.
 * 7: which Result a Run belongs to. 8: which Action started a Run.
 */
const VERSION = 8
const DATA = 'project.json'
const MEDIA = 'media/'
export const PROJECT_FILE_EXTENSION = '.higgsflow'

/** Far more than anybody puts on a Board. Everything in `project.json` is held in memory. */
const MOST_BYTES_OF_DATA = 64 * 1024 * 1024
const MOST_ROWS = 100_000
/** Each is read from Higgsfield after the import, which offers about 170. */
const MOST_MODELS = 300

/** A row as it is in the file: its Project is the only one there, and its place in the list says its position. */
type PackedTable = 'nodes' | 'links' | 'attachedAssets' | 'runs' | 'jobs' | 'results'
type Packed<T extends PackedTable> = Omit<Rows[T], 'projectId' | 'position'>
/** Without what the user of this Mac lets their Agents spend. */
type PackedRun = Omit<Packed<'runs'>, 'budgetId'>
/** Without Higgsfield's id and words, which belong to the account of whoever exports. */
type PackedJob = Omit<Packed<'jobs'>, 'higgsfieldId' | 'reason'>

const amount = z.number().nonnegative()
const mediaKind = z.enum(['image', 'video', 'audio', '3d'])
/** As many as one press of Generate may ask for. */
const count = z.int().min(1).max(4)
const sent = z.record(z.string(), z.unknown())
const howMade = z.string().refine((text) => {
  try {
    return z.tuple([z.string(), sent]).safeParse(JSON.parse(text)).success
  } catch {
    return false
  }
})

const node = z.strictObject({
  id: z.string(), kind: z.enum(KINDS), name: z.string(), text: z.string(), modelId: z.string().nullable(),
  settings: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])),
  voice: z.strictObject({ id: z.string(), name: z.string(), type: z.string() }).nullable(),
  variants: count, x: z.number(), y: z.number(),
}) satisfies z.ZodType<Packed<'nodes'>>
const link = z.strictObject({ id: z.string(), from: z.string(), to: z.string(), port: z.string() }) satisfies z.ZodType<Packed<'links'>>
const attachedAsset = z.strictObject({
  id: z.string(), nodeId: z.string(), port: z.string(), resultId: z.string(),
}) satisfies z.ZodType<Packed<'attachedAssets'>>
const run = z.strictObject({
  id: z.string(), nodeId: z.string(), state: z.enum(['running', 'done', 'failed', 'interrupted']), kind: mediaKind, name: z.string(),
  prompt: z.string(), modelId: z.string(), modelName: z.string(), settings: sent, credits: amount, madeFrom: howMade, count,
  startedAt: z.int(), practice: z.boolean(), resultId: z.string().nullable(),
  action: z.enum(['generate', ...RESULT_ACTIONS]),
}) satisfies z.ZodType<PackedRun>
const job = z.strictObject({
  id: z.string(), runId: z.string(), state: z.enum(['waiting', 'sending', 'accepted', 'arrived', 'failed', 'unclear']),
  sentAt: z.int().nullable(),
}) satisfies z.ZodType<PackedJob>
const view = z.strictObject({
  turn: z.number(), tilt: z.number(), zoom: z.number(), centre: z.tuple([z.number(), z.number(), z.number()]), colours: z.boolean(),
}) satisfies z.ZodType<View3d>
const cameFrom = z.strictObject({
  resultId: z.string(), moment: amount.optional(), view: view.optional(), action: z.enum(RESULT_ACTIONS).optional(),
})
const result = z.strictObject({
  id: z.string(), nodeId: z.string(), runId: z.string().nullable(), jobId: z.string().nullable(), kind: mediaKind,
  status: z.enum(['new', 'kept', 'trashed']), origin: z.enum(['generated', 'file']), name: z.string(), file: z.string().refine(isMediaFile).nullable(),
  parts: z.array(z.string().refine(isMediaFile)), seed: z.int(),
  prompt: z.string(), modelId: z.string().nullable(), modelName: z.string().nullable(), settings: sent.nullable(), credits: amount,
  madeFrom: howMade.nullable(), createdAt: z.int(), practice: z.boolean(),
  cameFrom: cameFrom.nullable(),
}) satisfies z.ZodType<Packed<'results'>>

const projectData = z.strictObject({
  format: z.literal(FORMAT),
  version: z.literal(VERSION),
  name: z.string(),
  nodes: z.array(node),
  links: z.array(link),
  attachedAssets: z.array(attachedAsset),
  runs: z.array(run),
  jobs: z.array(job),
  results: z.array(result),
})
/** From before a Run said which Action started it. */
const dataOfVersion7 = projectData.extend({
  version: z.literal(7), runs: z.array(run.omit({ action: true })),
  results: z.array(result.extend({ cameFrom: cameFrom.omit({ action: true }).nullable() })),
})
/** From before a Run could belong to a Result. */
const dataOfVersion6 = dataOfVersion7.extend({ version: z.literal(6), runs: z.array(run.omit({ resultId: true, action: true })) })
/** From before a Result could be made out of another one. */
const dataOfVersion5 = dataOfVersion6.extend({ version: z.literal(5), results: z.array(result.omit({ cameFrom: true })) })
/** From before a Node could have a voice. */
const dataOfVersion4 = dataOfVersion5.extend({ version: z.literal(4), nodes: z.array(node.omit({ voice: true })) })
/** From before a Result could have several files. Version 2 looks the same as 3, only with fewer Ports. */
const dataOfVersion3 = dataOfVersion4.extend({ version: z.int().min(2).max(3), results: z.array(result.omit({ parts: true, cameFrom: true })) })
/** From before there were Jobs. Everything generated then was practice. */
const dataOfVersion1 = dataOfVersion3.omit({ jobs: true }).extend({
  version: z.literal(1),
  runs: z.array(run.omit({ practice: true, resultId: true, action: true })),
  results: z.array(result.omit({ parts: true, cameFrom: true, jobId: true, practice: true })),
})
/** What a Project file says about its Project. The ids are those of the Project it was made from. */
export type ProjectData = z.infer<typeof projectData>

/** Every file its Results have, once each. */
const filesIn = ({ results }: ProjectData): Set<string> => new Set(results.flatMap(({ file, parts }) => (file === null ? [] : [file, ...parts])))

/** The name for a Project file that the user is likely to want. */
export const projectFileName = (name: string): string => (safeName(name) || UNTITLED) + PROJECT_FILE_EXTENSION

/** What a Project file is made from, or needs from the core. See `Staging` in actions/action.ts. */
interface Outside {
  files: Files
  read<T>(work: (rows: RowStore, sql: Transaction) => Promise<T>): Promise<T>
  freeSpaceAt(folder: string): Promise<number>
  signal: AbortSignal
}

/**
 * Saves a Project with its files as one file. `path` holds the complete file afterwards, or what was there before.
 * Files that are missing are left out, and their Results still say what they were called.
 * Throws a `Refusal`. Changes made to the Project while this runs are not in it. Returns what it says about the Project.
 */
export async function exportProject(projectId: string, path: string, { files, read, freeSpaceAt, signal }: Outside): Promise<ProjectData> {
  const { data, folder } = await read(async (rows, sql) => ({ data: await pack(rows, sql, projectId), folder: await folderOf(sql, projectId) }))
  const unfinished = join(dirname(path), unfinishedExport())
  try {
    const media: Media[] = []
    for (const name of filesIn(data)) {
      const source = await files.find(folder, name)
      if (source) media.push({ name, source, size: (await stat(source)).size })
    }
    const json = Buffer.from(JSON.stringify(data))
    needRoom(await freeSpaceAt(dirname(path)), json.length + sizeOf(media))
    await writeArchive(unfinished, json, media, signal)
    // A file that could not be opened again would be worse than none.
    ;(await openProjectFile(unfinished)).close()
    await rename(unfinished, path)
    return data
  } catch (error) {
    await rm(unfinished, { force: true }).catch(() => {})
    if (error instanceof NotAProjectFile) noteError('An exported Project could not be read again', error)
    else if (error instanceof Refusal) throw error
    throw new Refusal(diskIsFull(error)
      ? 'The Project was not exported because the disk is full. Free some space and try again.'
      : `The Project could not be saved as "${basename(path)}". Check that the folder can be written to, and try again.`, { cause: error })
  }
}

async function pack(rows: RowStore, sql: Transaction, projectId: string): Promise<ProjectData> {
  const project = await rows.get('projects', projectId)
  if (!project) throw new Refusal('This Project no longer exists.')
  // Pictures from before there were files. They become files at every start, unless something was in the way.
  if ((await sql.query('SELECT 1 FROM results WHERE project_id = $1 AND picture_id IS NOT NULL LIMIT 1', [projectId])).rows.length) {
    throw new Refusal('Some pictures of this Project are not saved as files yet. Check that the disk is not full, start HiggsFlow again, and then export.')
  }
  return packProject(rows, project)
}

function withoutBudget(all: Packed<'runs'>): PackedRun {
  const { budgetId: _, ...run } = all
  return run
}

/** Elsewhere nobody goes on with one whose files are being uploaded, which was not sent, and nothing comes of one that was not recognised. */
const stateInFile = (state: JobState) => (state === 'uploading' ? 'waiting' : state === 'unrecognised' ? 'failed' : state)

export async function packProject(rows: RowStore, { id: projectId, name }: Rows['projects']): Promise<ProjectData> {
  const all = async <T extends PackedTable>(table: T) =>
    (await rows.all(table, { projectId } as Partial<Rows[T]>)).map((each) => {
      const { projectId: _, position: __, ...row } = each
      return row as unknown as Packed<T>
    })
  return {
    format: FORMAT, version: VERSION, name,
    nodes: await all('nodes'), links: await all('links'), attachedAssets: await all('attachedAssets'),
    runs: (await all('runs')).map(withoutBudget),
    jobs: (await all('jobs')).map(({ id, runId, state, sentAt }) => ({ id, runId, state: stateInFile(state), sentAt })),
    results: await all('results'),
  }
}

/**
 * What importing makes of the data: nobody goes on with a Run that was exported while it was running. A Job that may have been
 * sent keeps its Credits, but its Result can no longer be asked for.
 */
export const settled = (data: ProjectData): ProjectData => ({
  ...data,
  runs: data.runs.map((run) => (run.state === 'running' ? { ...run, state: missingResults(run, data.results) ? 'interrupted' : 'done' } : run)),
  jobs: data.jobs.map((job) => (['sending', 'accepted', 'unclear'].includes(job.state) ? { ...job, state: 'failed' } : job)),
})

/** The same when importing would make the same Project. */
export const fingerprintOf = (data: ProjectData): string => createHash('sha256').update(JSON.stringify(settled(data))).digest('hex')

interface Media { name: string; source: string; size: number }
const sizeOf = (all: { size: number }[]) => all.reduce((sum, { size }) => sum + size, 0)

async function writeArchive(path: string, json: Buffer, media: Media[], signal: AbortSignal): Promise<void> {
  const failed = new AbortController()
  const stop = AbortSignal.any([signal, failed.signal])
  const archive = new yazl.ZipFile()
  const output = archive.outputStream as Readable
  archive.on('error', (error: Error) => output.destroy(error))
  // The same for every file, so that it says nothing about this Mac.
  const options = { compress: false, mode: 0o100644, mtime: new Date() }
  archive.addBuffer(json, DATA, options)
  for (const { name, source, size } of media) {
    archive.addReadStreamLazy(MEDIA + name, { ...options, size }, (use) => {
      const content = createReadStream(source, { signal: stop })
      content.on('error', (error) => output.destroy(error))
      use(null, content)
    })
  }
  archive.end()
  try {
    // `flush`: the user may take the disk out right after.
    await pipeline(output, createWriteStream(path, { flags: 'wx', flush: true }), { signal: stop })
  } finally {
    failed.abort()
  }
}

/** Thrown for everything that this app would not have written. */
class NotAProjectFile extends Refusal {}
const damaged = (path: string, cause?: unknown) => new NotAProjectFile(
  `"${basename(path)}" is damaged or is not a HiggsFlow Project file. Nothing was imported.`, { cause },
)

/** A file from the archive. `read` fails with a `Refusal` if its content is not what was saved. */
export interface MediaInFile {
  name: string
  size: number
  read(): Promise<AsyncIterable<Uint8Array>>
}
export interface OpenProjectFile {
  data: ProjectData
  media: MediaInFile[]
  close(): void
}

/**
 * Opens a Project file, which anybody may have made, and checks everything in it except the content of the media.
 * Throws a `Refusal`. The names it gives for media lead nowhere but into the folder they are written to, and are those of media files.
 */
async function openProjectFile(path: string): Promise<OpenProjectFile> {
  let archive: yauzl.ZipFile | undefined
  try {
    // Anything else, such as a pipe, might never end.
    if (!isAbsolute(path) || !(await stat(path)).isFile()) throw new Error('Not a file')
  } catch (error) {
    throw new Refusal(`"${basename(path)}" could not be read.`, { cause: error })
  }
  try {
    archive = await yauzl.openPromise(path, { lazyEntries: true, autoClose: false, strictFileNames: true })
    const opened = archive
    // Without a listener, an error while media are read would end the app. Whoever reads hears of it too.
    archive.on('error', () => {})
    if (archive.entryCount > MOST_ROWS) throw new Error('Too many files')
    const entries = new Map<string, yauzl.Entry>()
    for await (const entry of archive.eachEntry()) {
      if (entries.has(entry.fileName)) throw new Error(`${entry.fileName} is there twice`)
      entries.set(entry.fileName, entry)
    }

    const content = entries.get(DATA)
    if (!content) throw new Error(`There is no ${DATA}`)
    checkEntry(content)
    if (content.uncompressedSize > MOST_BYTES_OF_DATA) throw new Error(`${DATA} is too large`)
    const chunks: Uint8Array[] = []
    for await (const chunk of await contentOf(opened, content, path)) chunks.push(chunk)
    const json: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)))
    const { version } = z.looseObject({ format: z.literal(FORMAT), version: z.int().min(1) }).parse(json)
    if (version > VERSION) {
      throw new Refusal(`"${basename(path)}" was saved by a newer version of HiggsFlow. Update HiggsFlow to import it.`)
    }
    const data = checkData(json, version)

    entries.delete(DATA)
    const files = filesIn(data)
    const media = [...entries.values()].map((entry): MediaInFile => {
      checkEntry(entry)
      const name = entry.fileName.slice(MEDIA.length)
      if (!entry.fileName.startsWith(MEDIA) || !files.has(name)) throw new Error(`${entry.fileName} belongs to no Result`)
      return { name, size: entry.uncompressedSize, read: () => contentOf(opened, entry, path) }
    })
    // Parts of the archive could be given out many times over.
    if (sizeOf(media) > archive.fileSize) throw new Error('More is in it than fits')
    return { data, media, close: () => opened.close() }
  } catch (error) {
    archive?.close()
    throw error instanceof Refusal ? error : damaged(path, error)
  }
}

/**
 * Opens a Project file and also refuses what this app could not go on working with. Exporting does not ask for that: a
 * Project that got so by an older version can still be deleted, which needs an export.
 */
export async function openFileToImport(path: string): Promise<OpenProjectFile> {
  const file = await openProjectFile(path)
  try {
    const { nodes, links, attachedAssets } = file.data
    const inPorts = [...links, ...attachedAssets]
    for (const { port } of inPorts) if (!isPortName(port)) throw damaged(path, new Error(`There is no Port "${port}"`))
    if (new Set(inPorts.map(placeInPort)).size < inPorts.length) throw damaged(path, new Error('Two things are in the same place of a Port'))
    if (new Set(nodes.flatMap(({ modelId }) => modelId ?? [])).size > MOST_MODELS) {
      throw new Refusal(`"${basename(path)}" uses more than ${MOST_MODELS} different Models. Nothing was imported.`)
    }
    if (tooLong({ nodes, links })) {
      throw new Refusal(`The texts passed down in "${basename(path)}" add up to more than ${LONGEST_TEXT.toLocaleString('en-US')} characters for one Node. Nothing was imported.`)
    }
    return file
  } catch (error) {
    file.close()
    throw error
  }
}

function checkEntry(entry: yauzl.Entry): void {
  if (!isNormalFile(entry)) throw new Error(`${entry.fileName} is not a normal file`)
  if (entry.compressionMethod !== 0 || entry.isEncrypted() || entry.compressedSize !== entry.uncompressedSize) {
    throw new Error(`${entry.fileName} is compressed or encrypted`)
  }
}

const contentOf = (archive: yauzl.ZipFile, entry: yauzl.Entry, path: string): Promise<AsyncIterable<Uint8Array>> =>
  contentOfEntry(archive, entry, (cause) => damaged(path, new Error(`${entry.fileName} could not be read`, { cause })))

/** Throws if the data is not that of a whole Project in which everything belongs together. */
function checkData(json: unknown, version: number): ProjectData {
  checkTexts(json)
  const data = version === VERSION ? projectData.parse(json) : fromVersion7(json, version)
  const { nodes, links, attachedAssets, runs, jobs, results } = data
  const lists = [nodes, links, attachedAssets, runs, jobs, results]
  if ([...lists, ...results.map(({ parts }) => parts)].reduce((sum, { length }) => sum + length, 0) > MOST_ROWS) throw new Error('Too much is in it')
  const [nodeIds, , , runIds, jobIds, resultIds] = lists.map((list) => {
    const ids = new Set(list.map(({ id }) => id))
    // The empty id stands for no Node.
    if (ids.size !== list.length || ids.has('')) throw new Error('Two things have the same id')
    return ids
  }) as [Set<string>, Set<string>, Set<string>, Set<string>, Set<string>, Set<string>]
  if (!links.every(({ from, to }) => nodeIds.has(from) && nodeIds.has(to))) throw new Error('A Link has no Node')
  if (!attachedAssets.every(({ nodeId, resultId }) => nodeIds.has(nodeId) && resultIds.has(resultId))) throw new Error('An Asset is in no Port')
  if (!jobs.every(({ runId }) => runIds.has(runId))) throw new Error('A Job has no Run')
  if (!runs.every(({ resultId, action }) => (resultId === null) === (action === 'generate'))) throw new Error('A Run did something else with its Result')
  if (!results.every(({ runId }) => runId === null || runIds.has(runId))) throw new Error('A Result has no Run')
  if (!results.every(({ jobId }) => jobId === null || jobIds.has(jobId))) throw new Error('A Result has no Job')
  if (!results.every(isTogether)) throw new Error('The files of a Result are not in one folder of their own')
  if (hasLoop(links)) throw new Error('Its Links make a loop')
  // On a disk that does not tell them apart, one would show up in place of the other.
  const files = filesIn(data)
  if (new Set([...files].map(alike)).size !== files.size) throw new Error('Two files have the same name')
  return data
}

/** Several files of a Result are in one folder, and a single one is in none. */
function isTogether({ file, parts }: ProjectData['results'][number]): boolean {
  const folders = new Set([file ?? '', ...parts].map((path) => path.slice(0, path.indexOf('/') + 1)))
  return folders.size === 1 && folders.has('') === !parts.length
}

/** The only ones that removed a background when version 7 was written. */
const REMOVERS = ['image_background_remover', 'video_background_remover']

/** Reads the version before this one, or one before that with the functions below. */
function fromVersion7(json: unknown, version: number): ProjectData {
  const data = version === 7 ? dataOfVersion7.parse(json) : fromVersion6(json, version)
  const actionBy = (modelId: string | null) => (REMOVERS.includes(modelId ?? '') ? 'remove_background' : 'upscale_result')
  return {
    ...data, version: VERSION,
    runs: data.runs.map((run) => ({ ...run, action: run.resultId === null ? 'generate' : actionBy(run.modelId) })),
    // The others are frames of a video and views of a 3D model.
    results: data.results.map((result) => {
      const { cameFrom } = result
      return cameFrom && cameFrom.moment === undefined && !cameFrom.view ? { ...result, cameFrom: { ...cameFrom, action: actionBy(result.modelId) } } : result
    }),
  }
}

function fromVersion6(json: unknown, version: number): z.infer<typeof dataOfVersion7> {
  const data = version === 6 ? dataOfVersion6.parse(json) : fromVersion5(json, version)
  return { ...data, version: 7, runs: data.runs.map((run) => ({ ...run, resultId: null })) }
}

function fromVersion5(json: unknown, version: number): z.infer<typeof dataOfVersion6> {
  const data = version === 5 ? dataOfVersion5.parse(json) : fromVersion4(json, version)
  return { ...data, version: 6, results: data.results.map((result) => ({ ...result, cameFrom: null })) }
}

function fromVersion4(json: unknown, version: number): z.infer<typeof dataOfVersion5> {
  const data = version === 4 ? dataOfVersion4.parse(json) : fromVersion3(json, version)
  return { ...data, version: 5, nodes: data.nodes.map((each) => ({ ...each, voice: null })) }
}

function fromVersion3(json: unknown, version: number): z.infer<typeof dataOfVersion4> {
  const data = version === 1 ? fromVersion1(json) : dataOfVersion3.parse(json)
  return { ...data, version: 4, results: data.results.map((result) => ({ ...result, parts: [] })) }
}

function fromVersion1(json: unknown): z.infer<typeof dataOfVersion3> {
  const { runs, results, ...data } = dataOfVersion1.parse(json)
  return {
    ...data, version: 3, jobs: [],
    runs: runs.map((run) => ({ ...run, practice: true })),
    results: results.map((result) => ({ ...result, jobId: null, practice: wasPractice(result) })),
  }
}

/** The database takes neither a zero character nor half of a pair. */
function checkTexts(json: unknown): void {
  const left = [json]
  while (left.length) {
    const value = left.pop()
    if (typeof value === 'string' && (value.includes('\0') || !value.isWellFormed())) throw new Error('A text is damaged')
    if (typeof value === 'object' && value !== null) for (const [name, inside] of Object.entries(value)) left.push(name, inside)
  }
}

/** Passing texts down a loop would never end. */
function hasLoop(links: ProjectData['links']): boolean {
  const next = Map.groupBy(links, ({ from }) => from)
  const into = new Map<string, number>()
  for (const { to } of links) into.set(to, (into.get(to) ?? 0) + 1)
  // Takes away the Links of Nodes that get nothing. Those of a loop stay.
  const free = [...next.keys()].filter((id) => !into.has(id))
  let taken = 0
  for (let id = free.pop(); id !== undefined; id = free.pop()) {
    for (const { to } of next.get(id) ?? []) {
      taken++
      into.set(to, into.get(to)! - 1)
      if (!into.get(to)) free.push(to)
    }
  }
  return taken < links.length
}

