import { readFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { protocol } from 'electron'

/** For tests: nothing the app does reaches the web. What it would find at `https://example.com/fox.png` is the file `fox.png` in this folder. */
export function answerForTheWeb(folder: string): void {
  protocol.handle('https', async ({ url }) => {
    const { hostname, pathname } = new URL(url)
    const file = hostname === 'example.com' ? await readFile(join(folder, basename(pathname))).catch(() => null) : null
    return file ? new Response(new Uint8Array(file)) : new Response(null, { status: 404 })
  })
}
