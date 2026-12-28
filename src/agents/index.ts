import { once } from 'node:events'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { Core } from '../core'
import type { AgentAccess, ConnectedAgent } from '../shared/agents'
import { noteError } from '../shared/errorNotes'
import type { Looks } from '../shared/looks'
import { ConnectedAgents, type ChatAccess } from './connected'
import { refusal, send, toRequest } from './http'
import { speakProtocol } from './protocol'

const HOST = '127.0.0.1'
const PATH = '/mcp'
/** How many ports to try when the user wants another one. */
const MORE_PORTS = 50

/** The Agent may show it to its user, or pass it on in its own words. */
const NOT_KNOWN = 'HiggsFlow does not let this Agent in: its secret is missing or wrong, or the user removed it. Ask the user to choose "Connect an agent" in HiggsFlow and to paste what it shows.'

export interface AgentServerOptions {
  /** The app's data folder. */
  folder: string
  port: number
  now?: () => number
  /**
   * Shows Agents what is in files, for one call. The server cannot do it by itself, because it knows only files. The signal is
   * aborted when nobody waits for the answer any more.
   */
  looks: (signal: AbortSignal) => Looks
  /** Of the app. Agents may show it. */
  version?: string
  /** Hears the name of an Agent when it uses a tool, and again when that has answered, which may take a while. */
  onWork?: (agent: string) => void
}

/** Lets Agents use the core over MCP. It knows nothing of Electron or the window. Rejects with a `Refusal`, a sentence for the user. */
export interface AgentServer {
  state(): AgentAccess
  /** Lets an Agent in. Its secret is given here and never again. */
  connect(name: string): Promise<{ agent: ConnectedAgent; secret: string }>
  /**
   * Lets in the Agent of the chat for one start of its program, and says where. It does what it does for this message. Its secret
   * is not saved, and has to be ended with the program. `stop` ends the program, for a user who stops the Agent somewhere else.
   */
  letIn(name: string, message: string, stop: () => Promise<void>): ChatAccess & { address: string }
  /** Takes the access of an Agent away, and declines what it waits for. The others notice nothing. */
  remove(id: string): Promise<void>
  /**
   * Stops an Agent, given by its name as the user sees it at work, until they let it continue, also after a restart. That holds at
   * once, even if it rejects because it could not be saved. See `Core.stopAgent`.
   */
  stop(name: string): Promise<void>
  letContinue(name: string): Promise<void>
  /** Tries again to listen, after `state` told of a problem. */
  listen(): Promise<void>
  /** Listens at another port from now on, because the user cannot free the one that is taken. Every Agent has to be told. */
  useAnotherPort(): Promise<void>
  close(): Promise<void>
}

export async function openAgentServer(core: Core, options: AgentServerOptions): Promise<AgentServer> {
  const { now = Date.now, version = '0', onWork = () => {} } = options
  const connected = await ConnectedAgents.open(options.folder, now)
  for (const { name, stopped } of connected.list) if (stopped) await core.stopAgent(name)
  const protocol = speakProtocol(core, version, options.looks, onWork)

  let port = connected.port ?? options.port
  let problem: string | null = null

  async function answer(incoming: IncomingMessage, outgoing: ServerResponse): Promise<Response> {
    const { host, origin, authorization } = incoming.headers
    // A website that gives its own name the address of this computer still sends that name.
    if (host !== `${HOST}:${port}` && host !== `localhost:${port}`) return refusal(403, 'HiggsFlow answers only at its own address on this computer.')
    // Only browsers send it.
    if (origin !== undefined) return refusal(403, 'HiggsFlow answers no websites.')
    const agent = connected.enter(/^Bearer (.+)$/i.exec(authorization ?? '')?.[1] ?? '')
    if (!agent) return refusal(401, NOT_KNOWN)
    if (incoming.url !== PATH) return refusal(404, `HiggsFlow answers at ${PATH}.`)
    return protocol.fetch(toRequest(incoming, outgoing), { authInfo: { token: '', clientId: agent.name, scopes: [], extra: { agent } } })
  }

  // An Agent thinks for longer than the usual five seconds. If a connection was closed just then, its next request would fail.
  const server = createServer({ keepAliveTimeout: 0 }, (incoming, outgoing) => {
    void answer(incoming, outgoing)
      .catch((error: unknown) => {
        noteError('An Agent got no answer', error)
        return refusal(500, 'HiggsFlow could not answer because something went wrong.')
      })
      .then((response) => send(response, outgoing))
  })

  // Without it, one that comes while the app runs would end the app.
  server.on('error', (error) => noteError('The Agent server had a problem', error))

  /** Tries to listen at this port. Says whether that worked, and remembers why not. */
  async function listenAt(wanted: number): Promise<boolean> {
    try {
      server.listen(wanted, HOST)
      await once(server, 'listening')
      ;({ port } = server.address() as AddressInfo)
      problem = null
      return true
    } catch (error) {
      port = wanted
      const isTaken = (error as NodeJS.ErrnoException).code === 'EADDRINUSE'
      if (!isTaken) noteError('Agents cannot connect', error)
      const why = isTaken
        ? `Port ${port} is used by another program, so no Agent can reach HiggsFlow. Quit that program and try again.`
        : `HiggsFlow could not use port ${port}, so no Agent can reach it. Try again.`
      problem = `${why} If that does not help, let HiggsFlow use another port. Each Agent then has to be connected again.`
      return false
    }
  }
  await listenAt(port)
  const address = () => `http://${HOST}:${port}${PATH}`

  return {
    state: () => ({ address: address(), problem, agents: connected.list }),
    async connect(name) {
      const given = await connected.add(name, port)
      // One with this name may have been removed.
      core.letAgentContinue(given.agent.name)
      return given
    },
    letIn: (name, message, stop) => ({ address: address(), ...connected.letIn(name, message, stop) }),
    async remove(id) {
      const agent = connected.list.find((each) => each.id === id)
      await connected.remove(id)
      if (agent) await core.stopAgent(agent.name)
    },
    async stop(name) {
      if (connected.list.some((agent) => agent.name === name)) return void (await Promise.all([core.stopAgent(name), connected.stop(name)]))
      await connected.stopInChat(name)
      // An answer that has ended may still wait for the user.
      await core.stopAgent(name)
    },
    async letContinue(name) {
      if (await connected.letContinue(name)) core.letAgentContinue(name)
    },
    async listen() {
      if (!server.listening) await listenAt(port)
    },
    async useAnotherPort() {
      if (server.listening) return
      const taken = port
      while (!(await listenAt(port + 1)) && port < taken + MORE_PORTS);
      if (server.listening) await connected.usePort(port)
      else await listenAt(taken)
    },
    async close() {
      await protocol.close()
      server.closeAllConnections()
      await new Promise((resolve) => { server.close(resolve) })
      await connected.saveActive()
    },
  }
}
