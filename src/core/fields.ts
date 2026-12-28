import type { Rows, Table } from '../shared/changes'
import { takesAssets } from '../shared/ports'

/**
 * What undoing a part has to know about each field: what somebody did who changed it, and which other rows it names. Whoever adds a
 * field or a table has to say so here, or the types do not fit. No Action has to do anything for it.
 */

/** The tables whose changes are in the Activity. */
export type Recorded = Exclude<Table, 'models' | 'voices'>

/** Another row that a row names. */
export interface Named {
  table: Recorded
  id: string
  /** Whether the row can only be there together with that one. */
  needed: boolean
}

export interface Field<Row> {
  /** What somebody did who changed it. Completes "Later, you …"; `it` is the name of the thing in quotes. */
  did(it: string, row: Row): string
  names?(row: Row): Named[]
  /** Whether it holds values by name that are changed one by one. */
  byName?: true
}
type FieldsOf<Row> = { [Name in keyof Required<Row>]: Field<Row> }

const needs = (table: Recorded, id: string | null): Named[] => (id ? [{ table, id, needed: true }] : [])
const mentions = (table: Recorded, id: string | null | undefined): Named[] => (id ? [{ table, id, needed: false }] : [])

const did = (words: string) => (it: string) => `${words} ${it}`
const changed: Field<unknown> = { did: did('changed') }
const moved: Field<unknown> = { did: did('moved') }

/** The Assets something was made from. */
const sentAssets = (settings: Record<string, unknown> | null): Named[] =>
  Object.entries(settings ?? {}).flatMap(([name, value]) => (takesAssets(name) ? [value].flat() : []))
    .flatMap((id) => (typeof id === 'string' ? mentions('results', id) : []))

export const FIELDS: { [T in Recorded]: FieldsOf<Rows[T]> } = {
  projects: { id: changed, position: changed, name: { did: did('renamed') }, budget: { did: did('changed the Budget of') } },
  nodes: {
    id: changed, projectId: changed, kind: changed, position: changed, x: moved, y: moved,
    name: { did: did('renamed') },
    text: { did: did('changed the text of') },
    modelId: { did: did('changed the Model of') },
    settings: { did: did('changed the settings of'), byName: true },
    voice: { did: did('changed the voice of') },
    variants: { did: did('changed the variants of') },
  },
  links: {
    id: changed, projectId: changed, port: changed, position: changed,
    from: { did: did('changed'), names: ({ from }) => needs('nodes', from) },
    to: { did: did('changed'), names: ({ to }) => needs('nodes', to) },
  },
  attachedAssets: {
    id: changed, projectId: changed, port: changed,
    // It is put there anew, which makes it the newest.
    position: { did: did('used') },
    nodeId: { did: did('changed'), names: ({ nodeId }) => needs('nodes', nodeId) },
    resultId: { did: did('changed'), names: ({ resultId }) => needs('results', resultId) },
  },
  runs: {
    id: changed, projectId: changed, state: changed, practice: changed, kind: changed, name: changed, prompt: changed, modelId: changed,
    modelName: changed, credits: changed, madeFrom: changed, count: changed, startedAt: changed, action: changed, position: changed,
    // It names a Budget, which is no row of its own.
    budgetId: changed,
    // One that has ended does not need its Node any more. Its Results do.
    nodeId: { did: did('changed'), names: ({ nodeId, state }) => (state === 'running' ? mentions('nodes', nodeId) : []) },
    // The same for the Result it works on.
    resultId: { did: did('changed'), names: ({ resultId, state }) => (state === 'running' ? mentions('results', resultId) : []) },
    settings: { did: did('changed'), names: ({ settings }) => sentAssets(settings) },
  },
  jobs: {
    id: changed, projectId: changed, state: changed, sentAt: changed, higgsfieldId: changed, reason: changed, position: changed,
    runId: { did: did('changed'), names: ({ runId }) => needs('runs', runId) },
  },
  results: {
    id: changed, projectId: changed, practice: changed, kind: changed, origin: changed, name: changed, file: changed, parts: changed,
    seed: changed, prompt: changed, modelId: changed, modelName: changed, credits: changed, madeFrom: changed, createdAt: changed,
    position: changed,
    status: { did: (it, { status }) => (status === 'kept' ? `kept ${it}` : status === 'trashed' ? `trashed ${it}` : `took ${it} back as undecided`) },
    nodeId: { did: did('changed'), names: ({ nodeId }) => mentions('nodes', nodeId) },
    runId: { did: did('changed'), names: ({ runId }) => needs('runs', runId) },
    jobId: { did: did('changed'), names: ({ jobId }) => needs('jobs', jobId) },
    settings: { did: did('changed'), names: ({ settings }) => sentAssets(settings) },
    cameFrom: { did: did('changed'), names: ({ cameFrom }) => mentions('results', cameFrom?.resultId) },
  },
  modelGroups: {
    id: changed, position: changed, name: { did: did('renamed') }, modelIds: { did: did('changed the Models of') },
    aspectRatio: { did: did('changed the format of') },
  },
}

type AnyField = Field<Rows[Recorded]>

/** Nothing for a field that is not known any more. */
export const fieldOf = (table: Recorded, name: string): AnyField | undefined => (FIELDS[table] as unknown as Record<string, AnyField>)[name]

const NAMING = Object.fromEntries(Object.entries(FIELDS).map(([table, fields]) => (
  [table, (Object.values(fields) as AnyField[]).flatMap(({ names }) => names ?? [])]
))) as Record<Recorded, NonNullable<AnyField['names']>[]>
/** The rows that this one names. */
export const namedIn = (table: Recorded, row: Rows[Recorded]): Named[] => NAMING[table].flatMap((names) => names(row))
