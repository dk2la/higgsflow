import { createHash, randomBytes } from 'node:crypto'
import { readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { Refusal } from '../core'
import type { ConnectedAgent } from '../shared/agents'
import type { ActingAgent } from '../shared/changes'
import { noteError } from '../shared/errorNotes'

const kept = z.object({
  id: z.string(), name: z.string(), connectedAt: z.number(), lastActive: z.number().nullable(),
  /** Tells whether a secret is the right one, and cannot be turned back into it. */
  fingerprint: z.string(),
  /** Files from before Agents could be stopped do not say it. */
  stopped: z.boolean().default(false),
})
type Kept = z.output<typeof kept>
const FILE = z.object({
  /** Where the Agents connect. It is part of what the user pasted, so it stays the same. */
  port: z.number(),
  agents: z.array(kept),
})

/** What the Agent in the chat gets for one start of its program. */
export interface ChatAccess {
  secret: string
  /** Lets nobody in with it any more. */
  end(): void
}

/** Which one it is, and for what it is started. */
export type AgentInChat = Omit<ActingAgent, 'kind'>

const newSecret = (): string => randomBytes(32).toString('base64url')
/** A secret has 256 random bits, so nobody can find it from its fingerprint by trying. */
const fingerprintOf = (secret: string): string => createHash('sha256').update(secret).digest('hex')

/** How long it may take until the file knows when an Agent was active. */
const SAVE_ACTIVE_MS = 60_000

/**
 * The Agents the user let in, and where they connect. They are kept in a file beside the database, not in it: a backup that is
 * restored would otherwise let in an Agent the user has removed since.
 */
export class ConnectedAgents {
  readonly #path: string
  readonly #now: () => number
  #port: number | null = null
  #agents: Kept[] = []
  #savedAt = 0
  /** Whether an Agent was active and the file does not say so yet. */
  #unsaved = false
  #last: Promise<void> = Promise.resolve()
  /** The Agents of the chat, by the fingerprints of their secrets. They are known here only, and gone when the app closes. */
  readonly #inChat = new Map<string, { actor: ActingAgent; stop: () => Promise<void> }>()

  private constructor(folder: string, now: () => number) {
    this.#path = join(folder, 'agents.json')
    this.#now = now
  }

  static async open(folder: string, now: () => number): Promise<ConnectedAgents> {
    const connected = new ConnectedAgents(folder, now)
    try {
      const { port, agents } = FILE.parse(JSON.parse(await readFile(connected.#path, 'utf8')))
      connected.#port = port
      connected.#agents = agents
    } catch (error) {
      // Then nobody gets in, and the user connects them again.
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') noteError('The connected Agents could not be read', error)
    }
    return connected
  }

  /** `null` until there is an Agent that knows it. */
  get port(): number | null { return this.#port }

  get list(): ConnectedAgent[] {
    return this.#agents.map((agent) => {
      const { fingerprint: _, ...shown } = agent
      return shown
    })
  }

  /** Lets an Agent in. Its secret is given here and never again. */
  async add(name: string, port: number): Promise<{ agent: ConnectedAgent; secret: string }> {
    if (!name.trim()) throw new Refusal('Give the Agent a name.')
    if (IN_CHAT.test(name.trim())) throw new Refusal('A name that ends with "(chat)" is for the Agent in the chat. Give it another one.')
    const secret = newSecret()
    const id = crypto.randomUUID()
    await this.#change((agents) => [...agents, {
      id, name: freeName(name.trim(), agents), connectedAt: this.#now(), lastActive: null, stopped: false, fingerprint: fingerprintOf(secret),
    }], port)
    return { agent: this.list.find((agent) => agent.id === id)!, secret }
  }

  usePort = (port: number): Promise<void> => this.#change((agents) => agents, port)

  remove = (id: string): Promise<void> => this.#change((agents) => agents.filter((agent) => agent.id !== id))

  /** Lets in the Agent of the chat, for this message. Its secret is written down nowhere. `stop` is what ends it. */
  letIn(agent: AgentInChat, stop: () => Promise<void>): ChatAccess {
    const secret = newSecret()
    const fingerprint = fingerprintOf(secret)
    this.#inChat.set(fingerprint, { actor: { kind: 'agent', ...agent }, stop })
    return { secret, end: () => { this.#inChat.delete(fingerprint) } }
  }

  /** Ends the work of the Agent with this name in every conversation of the chat. */
  async stopInChat(name: string): Promise<void> {
    await Promise.all([...this.#inChat.values()].map(({ actor, stop }) => (actor.name === name ? stop() : undefined)))
  }

  /** Remembers that the user stopped it. If that cannot be saved, it is tried again with whatever is saved next. */
  async stop(name: string): Promise<void> {
    const agent = this.#named(name)
    if (!agent) return
    agent.stopped = true
    await this.#change((agents) => agents).catch((error: unknown) => {
      this.#unsaved = true
      throw new Refusal(`“${name}” is stopped, but this could not be saved, so it could go on after the next start of HiggsFlow. Check that the disk is not full.`, { cause: error })
    })
  }

  /** Says whether it may go on now: not if the user has stopped it again meanwhile. */
  async letContinue(name: string): Promise<boolean> {
    const agent = this.#named(name)
    if (!agent) return false
    agent.stopped = false
    await this.#change((agents) => agents).catch((error: unknown) => {
      agent.stopped = true
      throw error
    })
    return !agent.stopped
  }

  #named = (name: string): Kept | undefined => this.#agents.find((agent) => agent.name === name)

  /** The Agent with this secret, if it was let in. It is active now. */
  enter(secret: string): ActingAgent | undefined {
    const fingerprint = fingerprintOf(secret)
    const agent = this.#agents.find((each) => each.fingerprint === fingerprint)
    if (!agent) return this.#inChat.get(fingerprint)?.actor
    agent.lastActive = this.#now()
    this.#unsaved = true
    if (Math.abs(agent.lastActive - this.#savedAt) >= SAVE_ACTIVE_MS) void this.saveActive()
    return { kind: 'agent', name: agent.name }
  }

  /** Ends when the file says it, also if that is under way already. Only for the user to look at, so nothing is wrong if it does not work. */
  async saveActive(): Promise<void> {
    if (!this.#unsaved) return this.#last
    await this.#change((agents) => agents).catch((error: unknown) => noteError('When the Agents were active was not saved', error))
  }

  /** One after another. What cannot be saved is not done, so that nobody seems to be removed who is back after a restart. */
  #change(change: (agents: Kept[]) => Kept[], port = this.#port): Promise<void> {
    this.#savedAt = this.#now()
    this.#unsaved = false
    const done = this.#last.then(async () => {
      const agents = change(this.#agents)
      // Whole or not at all, whatever happens meanwhile.
      await writeFile(`${this.#path}.new`, JSON.stringify({ port, agents }), { mode: 0o600 })
      await rename(`${this.#path}.new`, this.#path)
      this.#agents = agents
      this.#port = port
    }).catch((error: unknown) => {
      throw new Refusal('This was not saved, so nothing was changed. Check that the disk is not full and try again.', { cause: error })
    })
    this.#last = done.catch(() => {})
    return done
  }
}

/** How the names of the chat's Agents end, so that the Activity tells them apart from the same program in a terminal. */
const IN_CHAT = /\(chat\)$/i

/** The name, with a number if it is taken: the Activity tells Agents apart by their names. */
function freeName(name: string, agents: Pick<Kept, 'name'>[]): string {
  const taken = new Set(agents.map((agent) => agent.name.toLowerCase()))
  for (let number = 1; ; number++) {
    const free = number === 1 ? name : `${name} ${number}`
    if (!taken.has(free.toLowerCase())) return free
  }
}
