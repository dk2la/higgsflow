import { describedModel, favouriteModel } from '../shared/models'
import type { Kind, Model, ModelSummary } from '../shared/types'
import type { RowStore } from './rows'

/** Where the core learns about Models. Handed to it from outside; both may fail, for example with no connection. */
export interface ModelSource {
  list(): Promise<ModelSummary[]>
  get(id: string): Promise<Model>
}

export const NO_MODELS: ModelSource = {
  list: () => Promise.reject(new Error('There is no source of Models')),
  get: () => Promise.reject(new Error('There is no source of Models')),
}

/**
 * Thrown when an Action cannot go on without a description that has not been read yet. The Action is taken back, the
 * description is read while others go on, and the Action starts again.
 */
export class ModelNeeded extends Error {
  readonly id: string

  constructor(id: string) {
    super(`The Model ${id} is needed`)
    this.id = id
  }
}

/** Each one read at a time is a process of Higgsfield's CLI. */
const AT_ONCE = 4

/** Reads descriptions, a few at a time and none twice at once. */
export class ModelReader {
  readonly #read: (id: string) => Promise<void>
  /** Waiting or being read. */
  readonly #asked = new Map<string, Promise<boolean>>()
  readonly #waiting = new Map<string, () => void>()
  #busy = 0
  #stopped = false

  /** `read` reads a description and remembers it. */
  constructor(read: (id: string) => Promise<void>) {
    this.#read = read
  }

  /** False if that did not work, which is normal without a connection. With `first`, an Action waits for it. */
  read(id: string, first = false): Promise<boolean> {
    if (this.#stopped) return Promise.resolve(false)
    let asked = this.#asked.get(id)
    if (!asked) {
      asked = new Promise<void>((begin) => { this.#waiting.set(id, begin) })
        .then(() => this.#read(id))
        .then(() => true, () => false)
        .finally(() => {
          this.#asked.delete(id)
          this.#busy--
          this.#goOn()
        })
      this.#asked.set(id, asked)
    }
    this.#goOn(first ? id : undefined)
    return asked
  }

  /** Begins no more. Those that wait are never read. */
  stop(): void {
    this.#stopped = true
  }

  #goOn(first?: string): void {
    const begin = first === undefined ? undefined : this.#waiting.get(first)
    if (first !== undefined && begin) {
      // To the front of those that wait.
      const others = [...this.#waiting].filter(([id]) => id !== first)
      this.#waiting.clear()
      for (const [id, each] of [[first, begin] as const, ...others]) this.#waiting.set(id, each)
    }
    while (!this.#stopped && this.#busy < AT_ONCE) {
      const [next] = this.#waiting
      if (!next) return
      this.#waiting.delete(next[0])
      this.#busy++
      next[1]()
    }
  }
}

/** The Models as they were last read from Higgsfield, for one Action. */
export class KnownModels {
  /** Models that were used without their descriptions. They are read after the Action is saved. */
  readonly wanted = new Set<string>()
  readonly #rows: RowStore
  readonly #unavailable: ReadonlySet<string>

  /** `unavailable` are those that were just asked for in vain. */
  constructor(rows: RowStore, unavailable: ReadonlySet<string>) {
    this.#rows = rows
    this.#unavailable = unavailable
  }

  /** The Model with its description, which is read first if need be. `null` if that is not possible now. */
  async describe(id: string): Promise<Model | null> {
    const model = describedModel(await this.#rows.get('models', id))
    if (!model && !this.#unavailable.has(id)) throw new ModelNeeded(id)
    return model
  }

  /** What is known of the Model without waiting, or `null` if nothing is. */
  async find(id: string): Promise<ModelSummary | null> {
    const row = await this.#rows.get('models', id)
    if (row && !row.params) this.wanted.add(id)
    return row
  }

  /** The first Model of this kind in the user's groups, else the first there is. */
  async favourite(kind: Kind): Promise<string | null> {
    if (kind === 'text') return null
    const id = favouriteModel(kind, await this.#rows.all('models', { kind, listed: true }), await this.#rows.all('modelGroups'))
    if (id) await this.find(id)
    return id
  }
}

/** Remembers a description. */
export async function rememberModel(rows: RowStore, { id, name, kind, params, rules }: Model): Promise<void> {
  const known = await rows.get('models', id)
  if (known) await rows.update('models', id, { name, kind, params, rules })
  else await rows.insert('models', { id, name, kind, params, rules, listed: false, position: await rows.nextPosition() })
}

/** Remembers the list. A Model that is no longer in it stays known, because Nodes may use it. */
export async function rememberList(rows: RowStore, list: ModelSummary[]): Promise<void> {
  const known = new Map((await rows.all('models')).map((model) => [model.id, model]))
  const listed = new Map(list.map((model, position) => [model.id, { ...model, position }]))
  for (const { id, name, kind, position } of listed.values()) {
    if (known.has(id)) await rows.update('models', id, { name, kind, position, listed: true })
    else await rows.insert('models', { id, name, kind, position, listed: true, params: null, rules: null })
  }
  for (const id of known.keys()) if (!listed.has(id)) await rows.update('models', id, { listed: false })
}
