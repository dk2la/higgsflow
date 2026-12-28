import type { Readable } from 'node:stream'
import * as yazl from 'yazl'

type Content = Buffer | string
const SYMBOLIC_LINK = 0o120777
const NORMAL_FILE = 0o100644

/**
 * An archive with these files, under names that may lead anywhere. `null` is a folder. With `says`, it claims that its first file is
 * that large.
 */
export async function zipOf(files: Record<string, Content | { linkTo: string } | null>, { says }: { says?: number } = {}): Promise<Buffer> {
  const archive = new yazl.ZipFile()
  // The library refuses names that lead elsewhere, so they are put in afterwards, in place of others of the same length.
  const renamed: [Buffer, Buffer][] = []
  for (const [index, [name, content]] of Object.entries(files).entries()) {
    if (content === null) {
      archive.addEmptyDirectory(name)
      continue
    }
    const safe = /^\/|\\|\.\./.test(name) ? `${index}`.padEnd(Buffer.byteLength(name), '_') : name
    if (safe !== name) renamed.push([Buffer.from(safe), Buffer.from(name)])
    const isLink = typeof content === 'object' && 'linkTo' in content
    archive.addBuffer(Buffer.from(isLink ? content.linkTo : content), safe, { compress: Buffer.byteLength(isLink ? content.linkTo : content) > 1000, mode: isLink ? SYMBOLIC_LINK : NORMAL_FILE })
  }
  archive.end()
  const chunks: Buffer[] = []
  for await (const chunk of archive.outputStream as Readable) chunks.push(chunk as Buffer)
  const zip = Buffer.concat(chunks)
  for (const [safe, name] of renamed) for (let at = zip.indexOf(safe); at >= 0; at = zip.indexOf(safe, at + 1)) name.copy(zip, at)
  // In the list at the end, which is what counts: 24 bytes after the beginning of an entry.
  if (says !== undefined) zip.writeUInt32LE(says, zip.indexOf('PK\x01\x02') + 24)
  return zip
}
