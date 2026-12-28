/**
 * What the app writes down when something goes wrong, for a file that the user can send to somebody. The message of an error can
 * hold anything: a prompt, a secret, the name of a Project, the output of a program. So it is never written, and neither is any
 * other text that was not typed into the source of the app. The compiler checks that, see `Constant`.
 */

declare const checked: unique symbol
/** Text that is safe to write. Only this module makes it. */
export type ErrorNote = string & { readonly [checked]: true }

/** `never` for a text that is only known when the app runs, also when a part of it is. */
type Constant<Text extends string> = {} extends Record<Text, 1> ? never : Text
/** The same for one more fact. `any` is refused too, because it is what comes from outside. */
type Fact<Value> = 0 extends 1 & Value ? never
  : Value extends number | boolean | Date | null | undefined ? Value
  : Value extends string ? Constant<Value> : never
type Facts<Given> = { [Name in keyof Given]: Name extends string ? [Constant<Name>] extends [never] ? never : Fact<Given[Name]> : never }

/** Where the app's own code is. */
let ownPlaces: string[] = []
let keep: (note: ErrorNote) => void = () => {}

/** Says where notes go. `places` are the folders or addresses of the app's own code: only of that code are places noted. */
export function keepErrorNotes(places: string[], keeper: (note: ErrorNote) => void): void {
  ownPlaces = places
  keep = keeper
}

/**
 * Notes that something went wrong. `what` is a sentence without anything of the user in it. Of the error only facts are kept: its
 * kind, its code and where in the app it happened. `more` takes numbers, dates, yes or no, and words from the source, such as the id
 * of a program. The terminal of a developer shows everything. Never fails.
 */
export function noteError<const What extends string, const More extends object>(
  what: What & Constant<What>, error?: unknown, more?: More & Facts<More>,
): void {
  // oxlint-disable-next-line no-console -- this is where every note goes to the terminal
  console.error(what, ...[error, more].filter((each) => each != null))
  try {
    keep([what, ...(more ? moreFacts(more) : []), ...(error == null ? [] : factsOf(error))].join('\n') as ErrorNote)
  } catch {
    // Whoever notes an error has another one to deal with already.
  }
}

function moreFacts(more: object): string[] {
  const facts = Object.entries(more).flatMap(([name, value]: [string, unknown]) => (value == null ? [] : `${name}: ${asWritten(value)}`))
  return facts.length ? [`  ${facts.join(', ')}`] : []
}

function asWritten(value: unknown): string {
  if (value instanceof Date) return value.toJSON() ?? '?'
  // What a program answered may have been taken for a word it was not.
  if (typeof value === 'string') return /^[\w-]{1,24}$/.test(value) ? value : '?'
  return typeof value === 'number' || typeof value === 'boolean' ? String(value) : '?'
}

/** More would only push older notes out of the file. */
const MOST_ERRORS = 8

/** An error and what caused it, however deep. */
function factsOf(error: unknown): string[] {
  const lines: string[] = []
  const waiting = [error]
  for (let count = 0; waiting.length && count < MOST_ERRORS; count++) {
    const next = waiting.shift()
    lines.push(`  ${count ? 'because of ' : ''}${kindOf(next)}`)
    if (!(next instanceof Error)) continue
    lines.push(...framesOf(next))
    if (next.cause != null) waiting.push(next.cause)
    if (next instanceof AggregateError) waiting.push(...next.errors)
  }
  return lines
}

/** What Node.js, Electron and the database call their errors. */
const CODE = /^(?:E[A-Z0-9_]{2,15}|(?:UND_)?ERR_[A-Z0-9_]{2,60}|(?:\d\w|P0|XX)[0-9A-Z]{3})$/
/** Facts of an error by their names, and what they look like. A number is always one. Whatever else looks different is text from somewhere. */
const FACTS: [names: string[], label: string, form?: RegExp][] = [
  [['code'], 'code', CODE],
  [['syscall'], 'in', /^(?:open|read|write|close|scandir|access|l?stat|statfs|mkdir|rmdir|rename|unlink|copyfile|spawn|kill|connect|listen|bind|getaddrinfo)\b/],
  [['signal'], 'signal', /^SIG[A-Z0-9]{2,8}$/],
  [['exit', 'exitCode'], 'exit'],
  [['status', 'statusCode'], 'status'],
]

function kindOf(error: unknown): string {
  if (!(error instanceof Error)) return `${typeof error === 'object' ? 'an' : 'a'} ${typeof error}`
  const name = error.constructor.name
  const facts = FACTS.flatMap(([names, label, form]) => {
    const fact = names.map((each) => (error as unknown as Record<string, unknown>)[each]).find((each) => each !== undefined)
    const known = Number.isInteger(fact) ? String(fact) : typeof fact === 'string' ? form?.exec(fact)?.[0] : undefined
    return known ? [`${label} ${known}`] : []
  })
  const alsoNamed = error.name !== name && /^[A-Z][A-Za-z]{2,30}Error$/.test(error.name) ? ` ${error.name}` : ''
  return [name + alsoNamed, ...facts].join(', ')
}

/** The lines of the stack that name a place in the app or in Node.js. A message can hold lines that look like others. */
function framesOf(error: Error): string[] {
  return (error.stack ?? '').split('\n').flatMap((line) => {
    const [, by, place, at] = /^\s+at (?:((?:(?:async|new|get|set) )*[\w$.<>#]+(?: \[as [\w$]+\])?) \(|async )?([^()]+?)(:\d+:\d+)\)?$/.exec(line) ?? []
    const own = place === undefined ? null : ownPlace(place)
    return own === null ? [] : [`    at ${by ? `${by} ` : ''}${own}${at}`]
  })
}

function ownPlace(place: string): string | null {
  if (/^node:[\w/]+$/.test(place)) return place
  const folder = ownPlaces.find((each) => place.startsWith(each))
  return folder === undefined ? null : place.slice(folder.length).replace(/^\//, '')
}
