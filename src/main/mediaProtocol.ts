import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { Readable } from 'node:stream'
import type { ReadableStream } from 'node:stream/web'
import { net, protocol } from 'electron'
import type { Core } from '../core'
import { idInUrl, MEDIA_SCHEME, previewInUrl, resultInUrl } from '../shared/connection'
import { mediaType } from '../shared/media'

/** Has to be called before the app is ready. */
export function allowMediaProtocol(): void {
  // `stream` is what lets a video be played and searched before all of it was read, `corsEnabled` what lets the page take
  // pictures out of one, and `supportFetchAPI` what lets it read all of a sound or 3D model.
  protocol.registerSchemesAsPrivileged([{ scheme: MEDIA_SCHEME, privileges: { standard: true, secure: true, stream: true, corsEnabled: true, supportFetchAPI: true } }])
}

/**
 * Lets the window show the files of Results, and nothing else on the disk: it names a Result, never a path, and the core
 * says where the file is. The same goes for what is kept to show a Result, of which `previewOf` gives the path, and for the example of a voice
 * and the picture of a found Job, which are on the web.
 */
export function serveMedia(opening: Promise<Core>, previewOf: (resultId: string, version: string) => Promise<string | null>): void {
  protocol.handle(MEDIA_SCHEME, async (request) => {
    const [voice, job, preview] = [idInUrl(request.url, 'voice'), idInUrl(request.url, 'job'), previewInUrl(request.url)]
    if (voice !== null) return fromWeb(opening.then((core) => core.exampleOf(voice)), 'audio/mpeg')
    if (job !== null) return fromWeb(opening.then((core) => core.pictureOfJob(job)), 'image/webp')
    const asked = resultInUrl(request.url)
    const finding = preview ? previewOf(preview.id, preview.version) : opening.then((core) => asked && core.fileOf(asked.id, asked.name))
    const path = await finding.catch(() => null)
    return path === null ? new Response(null, { status: 404 }) : fileResponse(path, request.headers.get('range')).catch(() => new Response(null, { status: 404 }))
  })
}

/** Asked for like a file and not by the page, which may not load anything from the web. `type` is what it is if the web does not say. */
async function fromWeb(finding: Promise<string | null>, type: string): Promise<Response> {
  const address = await finding.catch(() => null)
  if (address === null) return new Response(null, { status: 404 })
  const answer = await net.fetch(address, { credentials: 'omit' }).catch(() => null)
  if (!answer?.ok) return new Response(null, { status: 502 })
  const headers = { 'content-type': answer.headers.get('content-type') ?? type, 'access-control-allow-origin': '*', 'x-content-type-options': 'nosniff' }
  return new Response(answer.body, { headers })
}

/** The file, or the part of it that is asked for. */
async function fileResponse(path: string, range: string | null): Promise<Response> {
  const { size } = await stat(path)
  const headers: Record<string, string> = {
    'content-type': mediaType(path) ?? 'application/octet-stream',
    // Only the app's own page can ask.
    'access-control-allow-origin': '*',
    'x-content-type-options': 'nosniff',
    'accept-ranges': 'bytes',
    // The user may change the file in another program.
    'cache-control': 'no-cache',
  }
  const part = range === null ? null : partOf(range, size)
  if (part === 'outside') return new Response(null, { status: 416, headers: { ...headers, 'content-range': `bytes */${size}` } })
  const { start, end } = part ?? { start: 0, end: size - 1 }
  headers['content-length'] = String(end - start + 1)
  if (part) headers['content-range'] = `bytes ${start}-${end}/${size}`
  const body = size === 0 ? null : (Readable.toWeb(createReadStream(path, { start, end })) as ReadableStream<Uint8Array> as BodyInit)
  return new Response(body, { status: part ? 206 : 200, headers })
}

/** `null` for a range that is not understood, which means the whole file. Several ranges at once are not needed. */
function partOf(range: string, size: number): { start: number; end: number } | 'outside' | null {
  const [, first, last] = /^bytes=(\d*)-(\d*)$/.exec(range) ?? []
  if (!first && !last) return null
  const start = first ? Number(first) : Math.max(0, size - Number(last))
  const end = first && last ? Math.min(Number(last), size - 1) : size - 1
  if (first && last && Number(last) < start) return null
  return start < size ? { start, end } : 'outside'
}
