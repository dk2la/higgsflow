import { create } from 'zustand'
import type { Change } from '../../shared/changes'
import type { HiggsfieldState, Workspace } from '../../shared/higgsfield'
import { useCopy } from './copy'
import { readModels, readVoices } from './core'
import { useView } from './view'

/** How things stand with Higgsfield, for the one place that shows it. */
interface Higgsfield {
  /** As it was when somebody last looked. `null` until Higgsfield was asked for the first time. */
  state: HiggsfieldState | null
  /** The user is in the browser. */
  signingIn: boolean
  /** Why the last try to put something right did not work. */
  refused: string | null
}

export const useHiggsfield = create<Higgsfield>(() => ({ state: null, signingIn: false, refused: null }))

/** The workspace that pays, with what is left in it. `undefined` while nobody knows. */
export const usePayingWorkspace = (): Workspace | undefined =>
  useHiggsfield(({ state }) => state?.workspaces.find((workspace) => workspace.chosen))

/** While something is wrong, it is looked at again after this time. */
const LOOK_AGAIN_MS = 10_000
/** What was fine may have changed after this time, for example in the terminal. */
const OLD_MS = 60_000

/** How often it was asked for, and which of them was answered last and when. */
let asked = 0
let answered = { which: 0, at: 0 }
let timer: ReturnType<typeof setTimeout> | undefined
/** The Models or voices are to be read, whether or not they were before. */
let modelsWanted = false
let voicesWanted = false
/** The app chose the only workspace there is. If that did not help, it is up to the user. */
let choseOnly = false

/**
 * Finds out how things stand now. Reads the Models and voices as soon as that is possible, with `models` or `voices` also those
 * that were read before.
 */
export async function checkHiggsfield({ models = false, voices = models }: { models?: boolean; voices?: boolean } = {}): Promise<void> {
  modelsWanted ||= models
  voicesWanted ||= voices
  const mine = ++asked
  clearTimeout(timer)
  const state = await window.higgsflow.higgsfieldState()
  // Somebody asked again, because something changed meanwhile.
  if (mine !== asked) return
  if (state.problem?.kind !== 'no-workspace') choseOnly = false
  else if (state.workspaces.length === 1 && !choseOnly) {
    choseOnly = true
    return chooseWorkspace(state.workspaces[0]!.id)
  }
  answered = { which: mine, at: Date.now() }
  useHiggsfield.setState((before) => ({ state, refused: state.problem?.kind === before.state?.problem?.kind ? before.refused : null }))
  if (state.problem) timer = setTimeout(() => void checkHiggsfield(), LOOK_AGAIN_MS)

  const known = useCopy.getState()
  // What the app does not know may be no problem for the Models and voices.
  if (!state.problem || state.problem.kind === 'other') {
    if (modelsWanted || known.models === 'remembered') void readModels()
    if (voicesWanted || known.voices === 'remembered') void readVoices()
    modelsWanted = voicesWanted = false
  } else {
    if (known.models === 'reading') useCopy.setState({ models: 'remembered' })
    if (known.voices === 'reading') useCopy.setState({ voices: 'remembered' })
  }
}

/** Several Results of a Run often arrive one after the other. */
const AFTER_JOBS_MS = 1000
let afterJobs: ReturnType<typeof setTimeout> | undefined

/** Higgsfield takes the Credits for a Job, or gives them back, so what is left is another number now. */
function lookAfterJobs({ written }: Change): void {
  const isTaken = ({ table, row }: Change['written'][number]) => table === 'jobs' && row !== null && !['waiting', 'uploading', 'sending'].includes(row.state)
  if (!written.some(isTaken)) return
  clearTimeout(afterJobs)
  afterJobs = setTimeout(() => void checkHiggsfield(), AFTER_JOBS_MS)
}

/** The user comes back, perhaps from the browser or the terminal. */
function lookAfterReturn(): void {
  const { state } = useHiggsfield.getState()
  const isWrong = state?.problem || state?.untested
  if (answered.which === asked && (isWrong || Date.now() - answered.at > OLD_MS)) void checkHiggsfield()
}

/** Watches how things stand with Higgsfield, from now on. */
export function followHiggsfield(): void {
  window.addEventListener('focus', lookAfterReturn)
  window.higgsflow.onSetUpHiggsfield(() => { if (!useView.getState().firstStart) useView.setState({ dialog: { type: 'higgsfield' } }) })
  window.higgsflow.onChange(lookAfterJobs)
  void checkHiggsfield({ models: true })
}

/** Looks for the CLI too, as if the app had just been started. */
export async function lookForCli(): Promise<void> {
  await window.higgsflow.lookAgainForPrograms()
  await checkHiggsfield()
}

/** Opens the browser and waits until the user is done there. */
export async function signIn(): Promise<void> {
  useHiggsfield.setState({ signingIn: true, refused: null })
  const refused = await window.higgsflow.signIn()
  useHiggsfield.setState({ refused })
  // Those the user cloned belong to the account.
  await checkHiggsfield({ voices: true })
  useHiggsfield.setState({ signingIn: false })
}

export const stopSigningIn = (): Promise<void> => window.higgsflow.stopSigningIn()

export async function chooseWorkspace(id: string): Promise<void> {
  useHiggsfield.setState({ refused: null })
  const refused = await window.higgsflow.chooseWorkspace(id)
  useHiggsfield.setState({ refused })
  await checkHiggsfield({ voices: true })
}
