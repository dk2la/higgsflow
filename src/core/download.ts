import { Refusal } from './refusal'

/** Like the `fetch` of the web. */
export type Fetch = (address: string, init: RequestInit) => Promise<Response>

/** Something is wrong with the file itself, not with the way to it: trying again rarely helps. */
export class WrongFile extends Refusal {}

/** In milliseconds. Nothing else ends a connection that went silent. */
const LONGEST_SILENCE = 60_000
/** How much is written between two looks at the disk, in bytes. */
const LOOK_AFTER = 32 * 1024 * 1024

const notFetched = (cause: unknown) => new Refusal('The file could not be fetched from Higgsfield.', { cause })

/**
 * The content of a file on the web, as it comes. Only over https, so that nobody on the way can put another one in its place, and
 * only from the address itself. Calls `needRoomFor` with the bytes that are still to come, as far as that is known: it throws if the
 * disk has no room for them. Every failure is a `Refusal` that does not name the address.
 */
export async function* download(
  fetch: Fetch, address: string, signal: AbortSignal, needRoomFor: (bytes: number) => Promise<void>, silence = LONGEST_SILENCE,
): AsyncGenerator<Uint8Array, void, void> {
  if (!URL.canParse(address) || new URL(address).protocol !== 'https:') {
    throw new WrongFile('Higgsfield gave an address for the file that is not safe, so it was not fetched.')
  }
  const silent = new AbortController()
  let timer = setTimeout(() => silent.abort(), silence)
  const heard = () => { clearTimeout(timer); timer = setTimeout(() => silent.abort(), silence) }
  try {
    const response = await fetch(address, { signal: AbortSignal.any([signal, silent.signal]), redirect: 'error', credentials: 'omit' })
      .catch((error: unknown) => { throw notFetched(error) })
    if (!response.ok || !response.body) {
      const cause = Object.assign(new Error('The server gave no file'), { status: response.status })
      // It may be back later. Any other answer is about this file.
      if (response.status >= 500 || response.status === 429) throw notFetched(cause)
      throw new WrongFile('Higgsfield did not hand out the file.', { cause })
    }
    const size = Number(response.headers.get('content-length')) || 0
    await needRoomFor(size)
    let [came, looked] = [0, 0]
    const reader = response.body.getReader()
    try {
      for (;;) {
        const { done, value } = await reader.read().catch((error: unknown) => { throw notFetched(error) })
        if (done) break
        heard()
        came += value.length
        if (came - looked >= LOOK_AFTER) {
          looked = came
          await needRoomFor(Math.max(0, size - came))
        }
        yield value
      }
    } finally {
      // Also when nobody wants the rest.
      await reader.cancel().catch(() => {})
    }
    if (!came) throw notFetched(new Error('The file was empty'))
    // Not of one that was packed for the way: its size is that of the packed one.
    if (size && came !== size && !response.headers.has('content-encoding')) throw notFetched(new Error('The end of the file is missing'))
  } finally {
    clearTimeout(timer)
  }
}
