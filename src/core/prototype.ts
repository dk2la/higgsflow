import { isDeepStrictEqual } from 'node:util'
import type { PGlite, Transaction } from '@electric-sql/pglite'
import { z } from 'zod'
import type { Rows, Table } from '../shared/changes'
import { EXAMPLE_ID } from '../shared/example'
import { isPortName } from '../shared/ports'
import { KINDS, type Model, type ModelGroup, type Setting } from '../shared/types'
import { GROUPS } from './firstStart'
import { rememberModel } from './models'
import { addToMove } from './oldPictures'
import { wasPractice } from './practice'
import type { Entry } from './save'
import type { RowStore } from './rows'
import { madeFromWithResultIds } from './sentValues'

/** What the prototype kept in the browser storage under `higgsflow-prototype`. JSON has turned numbers that are none into null. */
const settings = z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])).transform((all) =>
  Object.fromEntries(Object.entries(all).filter((each): each is [string, Setting] => each[1] !== null)))
const mediaKind = z.enum(['image', 'video', 'audio', '3d'])
const storedProject = z.object({
  id: z.string(),
  name: z.string(),
  nodes: z.array(z.object({
    id: z.string(), kind: z.enum(KINDS), name: z.string(), text: z.string(), modelId: z.string().nullable(), settings,
    variants: z.int(), attached: z.record(z.string(), z.array(z.string())).default({}), x: z.number(), y: z.number(),
  })),
  links: z.array(z.object({ id: z.string(), from: z.string(), to: z.string(), port: z.string() })),
  results: z.array(z.object({
    id: z.string(), nodeId: z.string(), kind: mediaKind, status: z.enum(['new', 'kept', 'trashed']), origin: z.enum(['generated', 'file']),
    name: z.string(), src: z.string().nullable(), seed: z.int(), prompt: z.string(), modelName: z.string().nullable(), credits: z.number(),
    madeFrom: z.string().nullable(), createdAt: z.int(),
  })),
})
type StoredProject = z.infer<typeof storedProject>
const storage = z.object({
  state: z.object({
    projects: z.array(storedProject),
    projectId: z.string(),
    groups: z.array(z.object({ id: z.string(), name: z.string(), modelIds: z.array(z.string()), aspectRatio: z.string().nullable() })),
    /** Descriptions of Models as Higgsfield gave them. */
    details: z.record(z.string(), z.custom<Model>()),
  }),
})

export const isImported = async (database: PGlite): Promise<boolean> =>
  (await database.query<{ done: boolean }>('SELECT prototype_imported AS done FROM app_state')).rows[0]!.done

export const notImported = (diskFull: boolean): string =>
  diskFull
    ? 'What you made in the prototype could not be brought into this version because the disk is almost full. It is still there. Free some space and start HiggsFlow again.'
    : 'What you made in the prototype could not be brought into this version. It is still there, and HiggsFlow tries again at the next start.'

/**
 * Adds what was made in the prototype to what is there. Nothing the user made in this version is changed.
 * Its pictures wait in the database: `movePictures` makes files of them afterwards.
 */
export async function importPrototype(rows: RowStore, sql: Transaction, stored: string): Promise<Entry & { result: null }> {
  const { state } = storage.parse(JSON.parse(stored))
  const open = new Map<string, string>()
  for (const project of state.projects) open.set(project.id, await importProject(rows, sql, project))
  await importGroups(rows, sql, state.groups)

  // Without a connection, a Node works only if the description of its Model is known. One known here is newer.
  for (const id of new Set(state.projects.flatMap(({ nodes }) => nodes.map((node) => node.modelId)))) {
    const model = id !== null && Object.hasOwn(state.details, id) ? state.details[id] : undefined
    if (model && !(await rows.get('models', model.id))?.params) await rememberModel(rows, model)
  }
  await sql.query(
    `UPDATE app_state SET prototype_imported = true,
       last_project_id = coalesce(last_project_id, (SELECT id FROM projects WHERE id = $1))`,
    [open.get(state.projectId) ?? null],
  )
  return { actions: [], summary: '', result: null }
}

/** Returns the id the Project has now. */
async function importProject(rows: RowStore, sql: Transaction, project: StoredProject): Promise<string> {
  let replaced: Rows['projects'] | null = null
  if (project.id === EXAMPLE_ID) {
    if (isUnchangedExample(project)) return EXAMPLE_ID
    // The user knows the example as they left it, so theirs takes the place of an untouched one.
    if (!(await hasActivity(sql, EXAMPLE_ID))) replaced = await rows.get('projects', EXAMPLE_ID)
    if (replaced) await emptyProject(rows, EXAMPLE_ID)
  }
  // Activity left by a Project that is gone must not become that of this one.
  const isTaken = async () => (await rows.get('projects', project.id)) !== null || hasActivity(sql, project.id)
  const projectId = replaced || !(await isTaken()) ? project.id : crypto.randomUUID()
  if (replaced) await rows.update('projects', projectId, { name: project.name })
  else await rows.insert('projects', { id: projectId, name: project.name, budget: null, position: await rows.nextPosition() })

  const nodeIds = new Ids(rows, 'nodes')
  const resultIds = new Ids(rows, 'results')
  const nodes = new Set(project.nodes.map((node) => node.id))
  const results = new Set(project.results.map((result) => result.id))
  // Before the rows are written, or an id would be taken by the very row it belongs to.
  for (const id of [...nodes, ...project.results.map((result) => result.nodeId)]) await nodeIds.choose(id)
  for (const id of results) await resultIds.choose(id)

  for (const { attached, ...node } of project.nodes) {
    const nodeId = nodeIds.of(node.id)
    await rows.insert('nodes', { ...node, voice: null, id: nodeId, projectId, position: await rows.nextPosition() })
    for (const [port, assets] of Object.entries(attached)) {
      if (!isPortName(port)) continue
      for (const asset of new Set(assets)) {
        if (!results.has(asset)) continue
        await rows.insert('attachedAssets', {
          id: crypto.randomUUID(), projectId, nodeId, port, resultId: resultIds.of(asset), position: await rows.nextPosition(),
        })
      }
    }
  }
  for (const { from, to, port } of project.links) {
    if (!nodes.has(from) || !nodes.has(to) || !isPortName(port)) continue
    await rows.insert('links', {
      id: crypto.randomUUID(), projectId, from: nodeIds.of(from), to: nodeIds.of(to), port, position: await rows.nextPosition(),
    })
  }
  for (const { src, madeFrom, ...result } of project.results) {
    const id = resultIds.of(result.id)
    await rows.insert('results', {
      ...result, ...howItWasMade(madeFrom, resultIds), id, projectId, nodeId: nodeIds.of(result.nodeId), runId: null,
      jobId: null, practice: wasPractice(result), cameFrom: null, file: null, parts: [], position: await rows.nextPosition(),
    })
    if (src !== null) await addToMove(sql, id, src)
  }
  return projectId
}

/** Ids stay as they were, except those that something here already has, as everything in the example does. */
class Ids {
  readonly #rows: RowStore
  readonly #table: Table
  readonly #chosen = new Map<string, string>()

  constructor(rows: RowStore, table: Table) {
    this.#rows = rows
    this.#table = table
  }

  async choose(id: string): Promise<void> {
    if (this.#chosen.has(id)) return
    this.#chosen.set(id, (await this.#rows.get(this.#table, id)) ? crypto.randomUUID() : id)
  }

  of(id: string): string {
    return this.#chosen.get(id) ?? id
  }
}

/**
 * The prototype kept the Model and the values that were sent only in `madeFrom`, as `[modelId, values]`. The values name Results
 * by id, which has to be the new one, or the Node would become Outdated.
 */
function howItWasMade(madeFrom: string | null, resultIds: Ids): Pick<Rows['results'], 'madeFrom' | 'modelId' | 'settings'> {
  if (madeFrom === null) return { madeFrom, modelId: null, settings: null }
  z.tuple([z.string(), z.record(z.string(), z.unknown())]).parse(JSON.parse(madeFrom))
  return madeFromWithResultIds(madeFrom, (id) => resultIds.of(id))
}

/**
 * The user finds the Model groups as they left them in the prototype, also without the default ones they deleted there. Those
 * made or changed here stay as they are.
 */
async function importGroups(rows: RowStore, sql: Transaction, groups: ModelGroup[]): Promise<void> {
  const changedHere = new Set((await sql.query<{ id: string }>(
    `SELECT DISTINCT change->>'id' AS id FROM activity, jsonb_array_elements(changes) AS change WHERE change->>'table' = 'modelGroups'`,
  )).rows.map(({ id }) => id))
  const kept = new Set(groups.map(({ id }) => id))
  for (const { id } of GROUPS) {
    if (!kept.has(id) && !changedHere.has(id) && (await rows.get('modelGroups', id))) await rows.remove('modelGroups', id)
  }
  let position = Math.max(-1, ...(await rows.all('modelGroups')).map((group) => group.position))
  for (const { id, ...group } of groups) {
    const original = GROUPS.find((each) => each.id === id)
    if (original && isDeepStrictEqual({ id, ...group }, original)) continue
    const here = await rows.get('modelGroups', id)
    if (original && here && !changedHere.has(id)) await rows.update('modelGroups', id, group)
    else await rows.insert('modelGroups', { ...group, id: here || changedHere.has(id) ? crypto.randomUUID() : id, position: ++position })
  }
}

const hasActivity = async (sql: Transaction, projectId: string): Promise<boolean> =>
  (await sql.query('SELECT 1 FROM activity WHERE project_id = $1 LIMIT 1', [projectId])).rows.length > 0

async function emptyProject(rows: RowStore, projectId: string): Promise<void> {
  for (const table of ['links', 'attachedAssets', 'results', 'nodes'] as const) {
    for (const { id } of await rows.all(table, { projectId })) await rows.remove(table, id)
  }
}

/** The example as the prototype made it. It does not follow later changes to `example.ts`. */
const EXAMPLE_NODES = [
  ['characters', 'Characters', 'Realistic, soft evening light, same film look for everyone.', null, 1, 0, 0],
  ['anna', 'Anna', 'Anna, 28, short dark hair, red raincoat.', 'gpt_image_2_5', 2, 340, -260],
  ['max', 'Max', 'Max, 35, beard, grey hoodie, headphones.', 'gpt_image_2_5', 1, 340, 400],
  ['scenario', 'Scenario', 'Anna runs for the last tram in the rain. Max holds the door open for her.', null, 1, 0, 420],
  ['scene', 'Scene 1', 'Slow camera push along the platform.', 'seedance_2_0', 1, 720, 130],
]
const EXAMPLE_LINKS = [
  ['characters', 'anna', 'prompt'], ['characters', 'max', 'prompt'], ['scenario', 'scene', 'prompt'],
  ['anna', 'scene', 'image_references'], ['max', 'scene', 'image_references'],
]
const EXAMPLE_RESULTS = [['anna-1', 'kept'], ['anna-2', 'new'], ['max-1', 'new']]

/** Whether the user did nothing in it that they could miss. */
const isUnchangedExample = ({ name, nodes, links, results }: StoredProject): boolean =>
  name === 'Example: rainy city'
  && nodes.every((node) => !Object.keys(node.settings).length && !Object.values(node.attached).some((assets) => assets.length))
  && isDeepStrictEqual(nodes.map((node) => [node.id, node.name, node.text, node.modelId, node.variants, node.x, node.y]), EXAMPLE_NODES)
  && isDeepStrictEqual(links.map((link) => [link.from, link.to, link.port]), EXAMPLE_LINKS)
  && isDeepStrictEqual(results.map((result) => [result.id, result.status]), EXAMPLE_RESULTS)
