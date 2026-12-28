import type { IncomingMessage, ServerResponse } from 'node:http'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { ReadableStream } from 'node:stream/web'

/** The request as the MCP library takes it. It is aborted when the Agent goes away before it has the whole answer. */
export function toRequest(incoming: IncomingMessage, outgoing: ServerResponse): Request {
  const gone = new AbortController()
  outgoing.on('close', () => { if (!outgoing.writableFinished) gone.abort() })
  const { method = 'GET', headers } = incoming
  const hasBody = method !== 'GET' && method !== 'HEAD'
  return new Request(`http://${headers.host}${incoming.url}`, {
    method, signal: gone.signal,
    headers: Object.entries(headers).flatMap(([name, value]) => [value ?? []].flat().map((each): [string, string] => [name, each])),
    ...(hasBody && { body: Readable.toWeb(incoming) as BodyInit, duplex: 'half' }),
  })
}

/** An answer to somebody who does not get as far as the protocol, in the form that MCP programs show. */
export const refusal = (status: number, reason: string): Response =>
  Response.json({ jsonrpc: '2.0', id: null, error: { code: -32000, message: reason } }, { status })

export async function send(response: Response, outgoing: ServerResponse): Promise<void> {
  outgoing.writeHead(response.status, Object.fromEntries(response.headers))
  if (!response.body) return void outgoing.end()
  // It fails when the Agent goes away, which is its own affair.
  await pipeline(Readable.fromWeb(response.body as ReadableStream), outgoing).catch(() => {})
}
