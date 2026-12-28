import { isEmpty, isOfVoice, label, settingParams, takesVoice, unsupportedParams } from './params'
import { isPortName, mediaPorts, portLabel, type Port } from './ports'
import { brokenRules, paramsIn } from './rules'
import type { MediaKind, Model, Param, Rule, Voice } from './types'

/**
 * What a Model takes together, going by its rules. No Model is named here: whatever Higgsfield says about one is in its description.
 */

type Values = Record<string, unknown>

/** The rules about what is in the Ports for media, each with whether a setting other than the mode, or the voice, plays a part. */
function rulesOfPorts(model: Model): { rule: Rule; names: Set<string>; withSettings: boolean }[] {
  const ports = mediaPorts(model).map(({ id }) => id)
  const others = new Set([...settingParams(model).flatMap(({ name }) => (name === 'mode' ? [] : [name])), 'prompt'])
  return model.rules.flatMap((rule) => {
    const names = paramsIn(rule)
    return ports.some((name) => names.has(name)) ? [{ rule, names, withSettings: [...names].some((name) => others.has(name) || isOfVoice(name)) }] : []
  })
}

/**
 * The mode of a Model, if it has to match what is in the Ports, such as `text-to-video`. Any other, such as `pro`, can cost
 * more, so it is only the user's to choose.
 */
export function modeOfPorts(model: Model): Param | undefined {
  const mode = model.params.find(({ name }) => name === 'mode')
  return mode?.enum && rulesOfPorts(model).some(({ names }) => names.has('mode')) ? mode : undefined
}

/** The first mode that fits what is in the Ports, or the one that comes closest. The default goes before others. */
export function fittingMode(model: Model, values: Values): unknown {
  const mode = modeOfPorts(model)
  if (!mode) return values.mode
  const about = rulesOfPorts(model)
  // A setting can be changed to fit the mode, so it counts less than what is in the Ports.
  const inTheWay = (each: unknown) => brokenRules(model, { ...values, mode: each }, about.map(({ rule }) => rule))
    .reduce((sum, broken) => sum + (about.find(({ rule }) => rule === broken)!.withSettings ? 1 : about.length + 1), 0)
  let best: unknown = mode.default ?? mode.enum![0]
  let least = inTheWay(best)
  for (const each of mode.enum!) {
    const ways = inTheWay(each)
    if (ways < least) [best, least] = [each, ways]
  }
  return best
}

/** How many files are in each Port for media, or will be. */
export type Counts = Readonly<Record<string, number>>

/** The same values with that many files in the Ports. Only that they are there matters to a rule. */
export const withFiles = (model: Model, values: Values, counts: Counts): Values => ({
  ...values,
  ...Object.fromEntries(mediaPorts(model).map(({ id }) => {
    const isList = model.params.find(({ name }) => name === id)!.type.startsWith('array')
    const files = Array<string>(counts[id] ?? 0).fill('file')
    return [id, isList ? files : (files[0] ?? null)]
  })),
})

export interface Misfit {
  /** What is wrong and what to change, in words for the user. */
  message: string
  /** Something has to change. Otherwise the user may only not be done yet. */
  isWrong: boolean
  /** The parameters it is about. */
  names: ReadonlySet<string>
}

/**
 * What the Model's rules say against these values, with that many files in the Ports. `modeIsSet` says that the user chose the
 * mode; otherwise it follows whatever is changed.
 */
export function ruleMisfits(model: Model, values: Values, counts: Counts, modeIsSet: boolean): Misfit[] {
  const ports = mediaPorts(model)
  const ownMode = modeIsSet ? undefined : modeOfPorts(model)
  const broken = (counts: Counts, settings: Values = {}): Rule[] => {
    const all = withFiles(model, { ...values, ...settings }, counts)
    return brokenRules(model, ownMode ? { ...all, mode: fittingMode(model, all) } : all)
  }
  const now = broken(counts)
  const mends = (rules: Rule[]) => (more: Counts, settings?: Values): boolean => {
    const then = broken({ ...counts, ...more }, settings)
    return !then.some((rule) => rules.includes(rule)) && then.every((rule) => now.includes(rule))
  }
  const misfit = (rules: Rule[], sentence?: string): Misfit => {
    const names = new Set(rules.flatMap((rule) => [...paramsIn(rule)]))
    const about = ports.filter(({ id }) => names.has(id))
    const mended = mends(rules)
    const lacking = unsupportedParams(model).filter(({ name, type }) => names.has(name) && mended({}, { [name]: type.startsWith('array') ? ['any'] : 'any' }))
    const said = (sentence ?? sentenceOf(model, rules[0]!))
      + (lacking.length ? ` HiggsFlow does not support ${listed(lacking.map(({ name }) => `"${label(name)}"`), 'and')}.` : '')
    const setting = () => toSet(settingParams(model).filter(({ name }) => names.has(name) && name !== ownMode?.name), values, mended)
    if (!about.length) {
      const tooLong = names.has('prompt') && typeof values.prompt === 'string' && tooLongFor(model, values.prompt, mended)
      return tooLong ? { message: `${tooLong} ${oneOf(['shorten it', ...setting()].slice(0, MOST_WAYS))}`, isWrong: true, names } : { message: said, isWrong: false, names }
    }
    const adding = toAdd(about, counts, mended)
    const others = [
      ...toTakeOut(about.filter(({ id }) => counts[id]), counts, mended),
      ...setting(),
      ...(takesVoice(model) === 'possible' && !isEmpty(values.voice_id) && mended({}, { voice_id: null, voice_type: null }) ? ['choose no voice'] : []),
    ]
    return {
      message: [said, oneOf([...adding.slice(0, others.length ? MOST_WAYS - 1 : MOST_WAYS), ...others].slice(0, MOST_WAYS))].filter(Boolean).join(' '),
      isWrong: about.some(({ id }) => counts[id]) && (others.length > 0 || !adding.length),
      names,
    }
  }

  // The user did not choose this mode, so it is not the reason. That no mode takes all of it is.
  const ofMode = !ownMode ? [] : rulesOfPorts(model)
    .flatMap(({ rule, names, withSettings }) => (names.has('mode') && !withSettings && now.includes(rule) ? [rule] : []))
  const together = ports.filter(({ id }) => counts[id] && ofMode.some((rule) => paramsIn(rule).has(id)))
  if (together.length < 2) return now.map((rule) => misfit([rule]))
  const all = `${model.name} does not take ${listed(together.map((port) => `"${port.label}"`), 'and')} together.`
  return [misfit(ofMode, all), ...now.filter((rule) => !ofMode.includes(rule)).map((rule) => misfit([rule]))]
}

export const isOnlyAbout = (names: ReadonlySet<string>, all: ReadonlySet<string>): boolean => names.size > 0 && [...names].every((name) => all.has(name))

/** Settings the Model requires and has no default for. The app chooses only a mode that follows the Ports. */
export const neededSettings = (model: Model): Param[] =>
  settingParams(model).filter((param) => param.required && isEmpty(param.default) && param.name !== modeOfPorts(model)?.name)

/** Which of them are not set, and whether the voice is not chosen. `null` if there is nothing to say. */
export function missingSettings(model: Model, values: Values, voice: Voice | null): string | null {
  const missing = neededSettings(model).filter(({ name }) => isEmpty(values[name])).map(({ name }) => label(name))
  if (!voice && takesVoice(model) === 'needed') missing.unshift('voice')
  return missing.length ? `Set ${listed(missing.map((name) => `"${name}"`), 'and')} first.` : null
}

/** What the Model requires that the app cannot give it. `null` if there is nothing. */
export function unsupportedNeed(model: Model, values: Values): string | null {
  const unsupported = unsupportedParams(model)
  const required = unsupported.filter((param) => param.required && isEmpty(param.default)).map(({ name }) => `"${label(name)}"`)
  if (required.length) return `${model.name} needs ${listed(required, 'and')}, which HiggsFlow does not support. Choose another model.`
  const names = new Set(unsupported.map(({ name }) => name))
  const rule = brokenRules(model, values, model.rules.filter((each) => isOnlyAbout(paramsIn(each), names)))[0]
  return rule ? `${sentenceOf(model, rule)} HiggsFlow does not support that. Choose another model.` : null
}

/** More are not read. The rule itself is there too. */
const MOST_WAYS = 3
type Mended = (more: Counts, settings?: Values) => boolean
const ONE: Record<MediaKind, string> = { image: 'picture', video: 'video', audio: 'sound', '3d': '3D model' }

const toAdd = (ports: Port[], counts: Counts, mended: Mended): string[] =>
  ports.flatMap(({ id, label, kind, many }) => {
    const count = counts[id] ?? 0
    if ((count && !many) || !mended({ [id]: count + 1 })) return []
    return [`add ${count ? 'another' : 'a'} ${ONE[kind as MediaKind]} to "${label}"`]
  })

/** Far more than any Model takes. An imported Board can have any number in a Port, and each try takes time. */
const MOST_FILES = 200

/** The least that has to be taken out: some files of one Port, or everything in one or several. */
function toTakeOut(filled: Port[], counts: Counts, mended: Mended): string[] {
  const found: { ports: Port[]; way: string }[] = []
  for (const port of filled) {
    const count = counts[port.id]!
    const most = Math.min(count - 1, MOST_FILES)
    const left = Array.from({ length: most }, (_, index) => most - index).find((each) => mended({ [port.id]: each }))
    if (left) found.push({ ports: [port], way: `take ${count - left} out of "${port.label}"` })
  }
  const sets = Array.from({ length: 2 ** filled.length - 1 }, (_, index) => filled.filter((_, bit) => (index + 1) & (1 << bit)))
  for (const ports of sets.toSorted((a, b) => a.length - b.length)) {
    if (found.some((smaller) => smaller.ports.every((port) => ports.includes(port)))) continue
    if (!mended(Object.fromEntries(ports.map(({ id }) => [id, 0])))) continue
    found.push({ ports, way: `empty ${listed(ports.map((port) => `"${port.label}"`), 'and')}` })
  }
  return found.map(({ way }) => way)
}

const toSet = (params: Param[], values: Values, mended: Mended): string[] =>
  params.flatMap((param) => {
    const { name, type } = param
    const options = param.enum ?? (type.startsWith('boolean') ? [true, false] : null)
    // Which number or text would do, only the rule says.
    if (!options) return isEmpty(values[name]) ? [] : [`change "${label(name)}"`]
    const fitting = options.filter((option) => mended({}, { [name]: option }))
    if (fitting.length !== 1) return fitting.length ? [`change "${label(name)}"`] : []
    return [`set "${label(name)}" to ${typeof fitting[0] === 'boolean' ? (fitting[0] ? 'on' : 'off') : `"${fitting[0]}"`}`]
  })

/** What to say when the text of a Node has more characters than its Model takes. */
export function textTooLong(model: Pick<Model, 'name'>, has: number, most: number): string {
  const [over, all, fit] = [has - most, has, most].map((count) => count.toLocaleString('en-US'))
  return `The full text is ${over} ${over === '1' ? 'character' : 'characters'} too long: it has ${all}, and ${fit} is the most ${model.name} takes.`
}

/** As Higgsfield counts them, and the rules: a smiley is one, although it takes the place of two. */
export const charactersIn = (text: string): number => [...text].length

/** The same if the text only has to be shorter to mend what is broken. How much fits is found by trying: the rule alone knows it. */
function tooLongFor(model: Model, text: string, mended: Mended): string | null {
  const fits = (count: number) => mended({}, { prompt: 'x'.repeat(count) })
  const has = charactersIn(text)
  // Not if it is empty, or if what it says is wrong and not how much.
  if (has < 2 || !fits(1) || fits(has)) return null
  let [most, over] = [1, has]
  while (over - most > 1) {
    const middle = Math.floor((most + over) / 2)
    if (fits(middle)) most = middle
    else over = middle
  }
  return textTooLong(model, has, most)
}

const upperFirst = (text: string) => text.replace(/^[a-z]+(?!\w)/, (word) => word[0]!.toUpperCase() + word.slice(1))
const listed = (all: string[], last: 'and' | 'or') =>
  all.length < 2 ? (all[0] ?? '') : `${all.slice(0, -1).join(', ')} ${last} ${all.at(-1)}`
const oneOf = (ways: string[]) => (ways.length ? `${upperFirst(listed(ways, 'or'))}.` : '')

/** What a rule says, with the names the user sees on the Node. */
function sentenceOf(model: Model, { message }: Rule): string {
  const known = (name: string) => isPortName(name) || model.params.some((param) => param.name === name)
  // Names of one word, such as "video", are also used as normal words.
  const named = message.replace(/(['"`]?)\b([a-z0-9]+(?:_[a-z0-9]+)+)\b\1/g, (all, _, name: string) => (known(name) ? `"${portLabel(name) ?? label(name)}"` : all))
  return upperFirst(/[.!?]$/.test(named) ? named : `${named}.`)
}
