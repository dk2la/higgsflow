import { useRef } from 'react'
import { create } from 'zustand'
import { around, type BoardWithRuns } from '../../shared/around'
import { boardOf } from '../../shared/boardOf'
import { shownProject, type Rows, type Snapshot } from '../../shared/changes'
import { keepSame } from '../../shared/keepSame'
import { describedModel } from '../../shared/models'
import type { Model, ModelGroup, ModelSummary } from '../../shared/types'
import { useView } from './view'

/** The window's copy of what the core keeps. Only `core.ts` writes it. */
interface Copy {
  /** `null` until the first snapshot is there. */
  rows: Snapshot['rows'] | null
  /** What can be undone and redone. */
  steps: Snapshot['steps']
  /** Which Agents started the Runs that go on. */
  startedBy: Snapshot['startedBy']
  /** Why there is no snapshot. */
  failure: string | null
  /** Whether Higgsfield told us its Models since the window opened. */
  models: 'reading' | 'fresh' | 'remembered'
  /** The same for its voices. */
  voices: 'reading' | 'fresh' | 'remembered'
}

export const useCopy = create<Copy>(() => ({ rows: null, steps: {}, startedBy: {}, failure: null, models: 'reading', voices: 'reading' }))

/** Works something out again only when what it is made from is different. Then components see that nothing changed. */
function remember<From extends unknown[], Made>(make: (...from: From) => Made): (...from: From) => Made {
  let last: { from: From; made: Made } | undefined
  return (...from) => {
    if (!last || from.some((each, index) => each !== last!.from[index])) last = { from, made: make(...from) }
    return last.made
  }
}

/** A Project with everything on its Board. */
export interface OpenProject extends BoardWithRuns {
  id: string
  name: string
}

type AllRows = Snapshot['rows']
let last: OpenProject | undefined
/** What is in another Project changes the rows too, but nothing of this. */
const projectOf = remember((
  { id, name }: Rows['projects'], nodes: AllRows['nodes'], links: AllRows['links'], attachedAssets: AllRows['attachedAssets'],
  results: AllRows['results'], runs: AllRows['runs'], jobs: AllRows['jobs'],
): OpenProject => (last = keepSame(last, {
  id, name, ...boardOf({ nodes, links, attachedAssets, results }, id), runs: runs.filter((run) => run.projectId === id),
  jobs: jobs.filter((job) => job.projectId === id),
})))

const openRowIn = (rows: AllRows | null, id: string | null): Rows['projects'] | undefined => (rows ? shownProject(rows, id) : undefined)

function openProjectIn(rows: AllRows | null, id: string | null): OpenProject | undefined {
  const project = openRowIn(rows, id)
  if (!rows || !project) return undefined
  return projectOf(project, rows.nodes, rows.links, rows.attachedAssets, rows.results, rows.runs, rows.jobs)
}

/** `undefined` until the data is there, and when there is no Project. */
export const findProject = (): OpenProject | undefined => openProjectIn(useCopy.getState().rows, useView.getState().projectId)
/** The open Project without its Board, which also works for one that cannot be drawn. */
export function useOpenRow(): Rows['projects'] | undefined {
  const id = useView((view) => view.projectId)
  return useCopy((copy) => openRowIn(copy.rows, id))
}

const there = (project: OpenProject | undefined): OpenProject => {
  if (!project) throw new Error('No Project is open')
  return project
}
/** For what is only shown while a Project is open. */
export const currentProject = (): OpenProject => there(findProject())
export function useProject(): OpenProject {
  const id = useView((view) => view.projectId)
  return there(useCopy((copy) => openProjectIn(copy.rows, id)))
}
/** Only a part of it, or something worked out from it, for components of which there are many: they are drawn again only when that is different. */
export function usePart<Part>(partOf: (project: OpenProject) => Part): Part {
  const known = useRef<Part>(undefined)
  const id = useView((view) => view.projectId)
  return useCopy((copy) => (known.current = keepSame(known.current, partOf(there(openProjectIn(copy.rows, id))))))
}
/** What a Node depends on. */
export const useAround = (nodeId: string): BoardWithRuns => usePart((project) => around(project, nodeId))

const NONE: never[] = []
export const useProjects = (): Rows['projects'][] => useCopy((copy) => copy.rows?.projects ?? NONE)
export const useModelGroups = (): ModelGroup[] => useCopy((copy) => copy.rows?.modelGroups ?? NONE)
/** All that are known, also those that are gone. */
export const useVoices = (): Rows['voices'][] => useCopy((copy) => copy.rows?.voices ?? NONE)

const listed = remember((models: AllRows['models']): ModelSummary[] => models.filter((model) => model.listed))
const described = remember((models: AllRows['models']) =>
  new Map(models.flatMap((row) => { const model = describedModel(row); return model ? [[row.id, model] as const] : [] })))

/** The Models to choose from. */
export const listedModels = (): ModelSummary[] => listed(useCopy.getState().rows?.models ?? NONE)
export const useModels = (): ModelSummary[] => useCopy((copy) => listed(copy.rows?.models ?? NONE))
/** A Model with its description, once that is known. */
export const findModel = (id: string | null): Model | undefined =>
  id === null ? undefined : described(useCopy.getState().rows?.models ?? NONE).get(id)
export const useModel = (id: string | null | undefined): Model | undefined =>
  useCopy((copy) => (id ? described(copy.rows?.models ?? NONE).get(id) : undefined))
