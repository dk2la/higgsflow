import { app, clipboard, ipcMain } from 'electron'
import type { AgentServer } from '../agents'
import type { Core } from '../core'
import type { AgentAccess } from '../shared/agents'
import {
  AGENTS_ACCESS, AGENTS_AT_WORK, AGENTS_CONNECT, AGENTS_LET_CONTINUE, AGENTS_LISTEN, AGENTS_REMOVE, AGENTS_STOP, AGENTS_USE_ANOTHER_PORT, TEXT_COPY,
  type AgentsAnswer, type ConnectAnswer,
} from '../shared/connection'
import { noteError } from '../shared/errorNotes'
import { messageOf } from '../shared/messageOf'
import { looksUntil } from './looks'
import { toWindows } from './windows'

/** Where Agents connect, unless the user had to choose another port. Below those that macOS hands out by itself. */
const PORT = 43569

/**
 * Lets Agents in once the data is open, and the user say which, on the "Connect an agent" screen. That is not an Action:
 * no Agent may let in another one. When unseen, any free port is used and nothing goes to the user's clipboard.
 */
export function connectAgents(opening: Promise<Core>, folder: string, unseen: boolean): { started: Promise<AgentServer>; close(): Promise<void> } {
  let starting: Promise<AgentServer> | undefined
  const onWork = (agent: string) => {
    toWindows(AGENTS_AT_WORK, agent)
  }
  // Loaded only now: it brings a large library with it, for which the window would wait.
  const started = opening.then((core) => (starting = import('../agents').then(({ openAgentServer }) => openAgentServer(core, {
    folder, port: unseen ? 0 : PORT, version: app.getVersion(), looks: looksUntil, onWork,
  }))))
  started.catch((error: unknown) => noteError('Agents cannot connect', error))

  const answer = async <Extra extends object>(work: (server: AgentServer) => Promise<Extra | void>) => {
    try {
      const server = await started
      const extra = await work(server)
      return { ok: true as const, access: server.state(), ...(extra as Extra) }
    } catch (error) {
      return { ok: false as const, reason: messageOf(error) }
    }
  }
  ipcMain.handle(AGENTS_ACCESS, async (): Promise<AgentAccess> => (await started).state())
  ipcMain.handle(AGENTS_CONNECT, (_event, name: unknown): Promise<ConnectAnswer> =>
    answer((server) => server.connect(String(name))))
  ipcMain.handle(AGENTS_REMOVE, (_event, id: unknown): Promise<AgentsAnswer> => answer((server) => server.remove(String(id))))
  ipcMain.handle(AGENTS_STOP, (_event, name: unknown): Promise<AgentsAnswer> => answer((server) => server.stop(String(name))))
  ipcMain.handle(AGENTS_LET_CONTINUE, (_event, name: unknown): Promise<AgentsAnswer> => answer((server) => server.letContinue(String(name))))
  ipcMain.handle(AGENTS_LISTEN, (): Promise<AgentsAnswer> => answer((server) => server.listen()))
  ipcMain.handle(AGENTS_USE_ANOTHER_PORT, (): Promise<AgentsAnswer> => answer((server) => server.useAnotherPort()))
  ipcMain.handle(TEXT_COPY, (_event, text: unknown) => {
    if (!unseen) return clipboard.writeText(String(text))
    const test = globalThis as { copied?: string[] }
    test.copied = [...(test.copied ?? []), String(text)]
  })

  return {
    started,
    // Not opened yet, the server has let nobody in.
    close: async () => (await starting)?.close(),
  }
}
