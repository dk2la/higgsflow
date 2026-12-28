import { crc32 } from 'node:zlib'
import type * as yauzl from 'yauzl'

const TYPE_OF_FILE = 0o170000
const NORMAL_FILE = 0o100000

/** Whether an entry of a ZIP archive is a file with a content of its own, and not, for example, one that leads to another file. */
export function isNormalFile({ externalFileAttributes }: yauzl.Entry): boolean {
  // The upper half has the type of file on the system the archive was made on. Zero is not said.
  const type = (externalFileAttributes >>> 16) & TYPE_OF_FILE
  return !type || type === NORMAL_FILE
}

/** The content of a file in a ZIP archive. Whoever reads it gets what `damaged` makes of an error if it is not what was put in. */
export async function contentOfEntry(archive: yauzl.ZipFile, entry: yauzl.Entry, damaged: (cause: unknown) => Error): Promise<AsyncIterable<Uint8Array>> {
  const content = await archive.openReadStreamPromise(entry).catch((error: unknown) => { throw damaged(error) })
  return (async function* () {
    let sum = 0
    try {
      for await (const chunk of content as AsyncIterable<Buffer>) {
        sum = crc32(chunk, sum)
        yield chunk
      }
    } catch (error) {
      throw damaged(error)
    }
    if (sum !== entry.crc32) throw damaged(new Error('A file has other content than was saved'))
  })()
}
