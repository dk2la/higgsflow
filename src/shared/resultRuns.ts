import { missingFile, onlyPractice } from './board'
import type { Rows } from './changes'
import type { Price } from './credits'
import type { MediaKind, Model } from './types'

/**
 * What can be made of a finished picture or video by itself: a larger one, or one without its background. Each starts a Run that belongs
 * to that Result and not to its Node, so it does not matter what the Node holds by now. These are the names of the Actions.
 */
export const TASKS = ['upscale_result', 'remove_background'] as const
export type Task = (typeof TASKS)[number]

/** How many times as wide and as high. */
export const TIMES = [2, 4] as const
export type Times = (typeof TIMES)[number]

/** The Models for each, the one to take first at the front. Higgsfield does not say what a Model is for, so a new one is added here. */
const MODELS: Record<Task, Partial<Record<MediaKind, string[]>>> = {
  upscale_result: { image: ['topaz_image', 'bytedance_image_upscale'], video: ['topaz_video', 'bytedance_video_upscale'] },
  remove_background: { image: ['image_background_remover'], video: ['video_background_remover'] },
}
export const modelsFor = (task: Task, kind: MediaKind): string[] => MODELS[task][kind] ?? []

/** What the Run of a Result does, by its Model. */
export const taskOf = (modelId: string): Task => (Object.values(MODELS.remove_background).flat().includes(modelId) ? 'remove_background' : 'upscale_result')

const DOING: Record<Task, string> = { upscale_result: 'Upscaling', remove_background: 'Removing the background of' }
/** Begins a sentence about it: `Upscaling "Anna"`. */
export const doing = (task: Task, name: string): string => `${DOING[task]} "${name}"`

/** A picture or video as large as it is shown. */
export interface Measured {
  width: number
  height: number
  /** How many pictures a video has in a second, if its file says so. */
  fps?: number
}

/** What somebody would like to know before it starts. */
export interface OfferAsked {
  resultId: string
  task: Task
  /** For upscaling. Twice unless given. */
  times?: Times
  /** Left out, the app chooses one. */
  modelId?: string
}

/** What can be done now, and what it takes. */
export interface Offer {
  /** Those to choose from, in order. Without the ones Higgsfield does not offer now. */
  models: { id: string; name: string }[]
  /** The Model this is about. `null` if there is none. */
  modelId: string | null
  /** For upscaling: how large the Model makes it, such as "2048 × 2048" or "4k", or why it cannot. */
  sizes: { times: Times; makes: string | null; why: string | null }[]
  /** For one Result. Not known, too, if it cannot be done, and then the reason is why. */
  price: Price
}

/** A Run of this Result that does this and goes on. */
export const goingOnFor = (runs: Rows['runs'][], resultId: string, task: Task): Rows['runs'] | undefined =>
  runs.find((run) => run.resultId === resultId && run.state === 'running' && taskOf(run.modelId) === task)

const KINDS_TAKEN: Record<Task, string> = {
  upscale_result: 'Only a picture or a video can be upscaled.', remove_background: 'Only a picture or a video has a background to remove.',
}

/** Why this cannot be done with a Result, whatever Higgsfield offers, or `null`. `missing` are its files that are not there. */
export function keptFrom(task: Task, result: Rows['results'], runs: Rows['runs'][], missing: string[]): string | null {
  const { id, name, kind, status, practice, file } = result
  if (!modelsFor(task, kind).length) return KINDS_TAKEN[task]
  if (status === 'trashed') return `"${name}" is in the Trash. Restore it first.`
  if (practice) return onlyPractice(name)
  if (file === null) return `"${name}" has no file.`
  if (missing.length) return missing.map(missingFile).join(' ')
  if (goingOnFor(runs, id, task)) {
    return task === 'upscale_result' ? `"${name}" is already being upscaled.` : `The background of "${name}" is already being removed.`
  }
  return null
}

/**
 * How long the longer side is that a Model makes for what it calls a resolution. Higgsfield names only the words. If a Model means more
 * by one, something it could make is not offered, and nothing is offered that it could not.
 */
const LONGER_SIDE: Partial<Record<MediaKind, Record<string, number>>> = {
  image: { '1k': 1024, '2k': 2048, '4k': 4096, '8k': 8192 },
  video: { '720p': 1280, '1080p': 1920, '2k': 2560, '2160p': 3840, '4k': 3840, '8k': 7680 },
}
/** For a Model that takes a size in pixels. Higgsfield names no limit; the maker of the only one there is does. */
const LONGEST_SIDE = 32_000

const inPixels = ({ width, height }: Measured): string => `${width} × ${height}`

/** The settings with which a Model makes something so many times as large, and how large that is in words, or why it cannot. */
function enlarge({ name, params, kind }: Model, measured: Measured | null, times: Times): { settings: Record<string, unknown>; makes: string } | { why: string } {
  if (!measured) return { why: 'Its file does not say how large it is, so HiggsFlow cannot upscale it.' }
  const size = { width: measured.width * times, height: measured.height * times }
  const longer = Math.max(size.width, size.height)
  const wouldBe = `${times} times as large would be ${inPixels(size)}`
  if (['output_width', 'output_height'].every((side) => params.some((param) => param.name === side))) {
    if (longer > LONGEST_SIDE) return { why: `${wouldBe}. ${name} makes nothing that is longer than ${LONGEST_SIDE}.` }
    return { settings: { output_width: size.width, output_height: size.height }, makes: inPixels(size) }
  }
  const known = LONGER_SIDE[kind] ?? {}
  const steps = (params.find((param) => param.name === 'resolution')?.enum ?? [])
    .flatMap((step) => (known[step] ? [{ step, side: known[step] }] : [])).toSorted((a, b) => a.side - b.side)
  const largest = steps.at(-1)
  if (!largest) return { why: `HiggsFlow does not know how large ${name} makes something.` }
  const fitting = steps.find(({ side }) => side >= longer)
  return fitting
    ? { settings: { resolution: fitting.step, ...sameFrames(params, measured) }, makes: String(fitting.step) }
    : { why: `${wouldBe}. ${name} makes at most ${largest.step}.` }
}

/** What Higgsfield takes for a Model that asks how many pictures a second the video is to have. */
const [FEWEST_FRAMES, MOST_FRAMES] = [24, 60]
/** So that a video keeps its movement, and does not get what the Model makes unless told otherwise. */
const sameFrames = (params: Model['params'], { fps }: Measured): { fps?: number } =>
  (fps && params.some((param) => param.name === 'fps') ? { fps: Math.min(MOST_FRAMES, Math.max(FEWEST_FRAMES, Math.round(fps))) } : {})

/** Every value to send, or why this Model cannot do it. */
export function settingsFor(
  model: Model, { id, kind }: Pick<Rows['results'], 'id' | 'kind'>, measured: Measured | null, times: Times | undefined,
): { settings: Record<string, unknown>; makes: string | null } | { why: string } {
  const port = `${kind}_references`
  if (!model.params.some(({ name }) => name === port)) return { why: `${model.name} takes something else now than HiggsFlow knows.` }
  const enlarged = times === undefined ? { settings: {}, makes: null } : enlarge(model, measured, times)
  if ('why' in enlarged) return enlarged
  const usual = Object.fromEntries(model.params.map((param) => [param.name, param.default]))
  return { settings: { ...usual, [port]: [id], ...enlarged.settings }, makes: enlarged.makes }
}
