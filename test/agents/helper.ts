import { cp, mkdtemp, rm } from 'node:fs/promises'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { json } from 'node:stream/consumers'
import { Client, StreamableHTTPClientTransport, type ClientOptions } from '@modelcontextprotocol/client'
import { afterAll, beforeAll, inject, onTestFinished } from 'vitest'
import { openAgentServer, type AgentServer, type AgentServerOptions } from '../../src/agents'
import { openCore, type Core, type CoreOptions } from '../../src/core'
import type { Looks } from '../../src/shared/looks'
import { emptyFolder, newProject } from '../core/helper'

/** One core for all tests of a file, because opening one is slow. For tests that change nothing in it, or only Projects of their own. */
export function sharedCore(options: CoreOptions = {}): () => Core {
  let core: Core
  let folder: string
  beforeAll(async () => {
    folder = await mkdtemp(join(tmpdir(), 'higgsflow-agents-'))
    await cp(inject('template'), folder, { recursive: true })
    core = await openCore(folder, options)
  })
  afterAll(async () => {
    await core?.close()
    await rm(folder, { recursive: true, force: true })
  })
  return () => core
}

const nothing = () => Promise.reject(new Error('This test shows nothing'))
/** What the app shows to Agents, here only what the test gives. */
export const showing = (looks: Partial<Looks>) => () => ({ picture: nothing, video: nothing, model3d: nothing, sound: nothing, ...looks })

/** Opens the Agent server on a free port. Give the folder of an earlier one to test what is there after a restart. */
export async function openTestServer(core: Core, options: Partial<AgentServerOptions> = {}): Promise<AgentServer> {
  const server = await openAgentServer(core, { folder: await emptyFolder(), port: 0, looks: showing({}), ...options })
  onTestFinished(() => server.close())
  return server
}

/** The two forms of the protocol in use: what Claude Code asks for first, and what Codex does by default. */
export const FORMS = {
  '2026-07-28': { versionNegotiation: { mode: { pin: '2026-07-28' } } },
  '2025-06-18': { supportedProtocolVersions: ['2025-06-18'] },
} satisfies Record<string, ClientOptions>

export const enter = (server: AgentServer, secret: string, form?: keyof typeof FORMS) => enterAt(server.state().address, secret, form)

/** A real MCP client over HTTP, as Claude Code and Codex have one. */
export async function enterAt(address: string, secret: string, form: keyof typeof FORMS = '2026-07-28') {
  const client = new Client({ name: 'some-program', version: '1.0.0' }, FORMS[form])
  await client.connect(new StreamableHTTPClientTransport(new URL(address), {
    requestInit: { headers: { authorization: `Bearer ${secret}` } },
  }))
  onTestFinished(() => client.close())
  /** The text of a tool's answer, which has to be all there is in it. */
  async function textOf(name: string, input: Record<string, unknown>): Promise<{ text: string; isError: boolean }> {
    const { content, isError = false, structuredContent } = await client.callTool({ name, arguments: input })
    const [answer, ...others] = content
    if (answer?.type !== 'text' || others.length || structuredContent) throw new Error(`"${name}" did not answer with one text`)
    return { text: answer.text, isError }
  }
  return {
    client,
    textOf,
    /** Calls a tool that must answer, and gives what it said. */
    async read<Answer = unknown>(name: string, input: Record<string, unknown> = {}): Promise<Answer> {
      const { text, isError } = await textOf(name, input)
      if (isError) throw new Error(`"${name}" was refused: ${text}`)
      return JSON.parse(text) as Answer
    },
    /** Calls a tool that must refuse, and gives the sentence. */
    async refused(name: string, input: Record<string, unknown> = {}): Promise<string> {
      const { text, isError } = await textOf(name, input)
      if (!isError) throw new Error(`"${name}" was accepted`)
      return text
    },
  }
}

/** An Agent that was let in, and a Project of its own that the user has open. */
export async function startIn(core: Core, name: string, options?: Partial<AgentServerOptions>) {
  const film = await newProject(core, name)
  await core.useProject(film.id)
  const server = await openTestServer(core, options)
  return { core, film, agent: await enter(server, (await server.connect('Codex')).secret) }
}

/** Asks for the list of tools with exactly these headers, which no MCP client would send. Gives the reason if it is refused. */
export const ask = (address: string, headers: Record<string, string | undefined>): Promise<{ status?: number; reason?: string }> =>
  new Promise((resolve, reject) => {
    const given = Object.fromEntries(Object.entries(headers).filter(([, value]) => value !== undefined))
    request(address, {
      method: 'POST', signal: AbortSignal.timeout(5000),
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-06-18', ...given },
    }, (response) => {
      const status = response.statusCode!
      if (status !== 200) return void (json(response) as Promise<{ error: { message: string } }>).then(({ error }) => resolve({ status, reason: error.message }), reject)
      response.resume()
      resolve({ status })
    }).on('error', reject).end(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }))
  })

/** What somebody with this secret gets: 200, or 401 for one that is not let in. */
export const status = async (address: string, secret: string) =>
  (await ask(address, { host: new URL(address).host, authorization: `Bearer ${secret}` })).status
