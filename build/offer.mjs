import { once } from 'node:events'
import { createReadStream } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { basename, join, resolve } from 'node:path'
import { pipeline } from 'node:stream/promises'

/**
 * `node build/offer.mjs <folder>` offers the files of a release to the apps on this Mac, as GitHub does once it is published, until it is
 * stopped. An app looks here when it is started with `HIGGSFLOW_UPDATES`. CONTRIBUTING.md says how to try an update with it.
 *
 * The folder has what `build/downloads.mjs` makes, or what the draft has. With `notes.md` in it, that is the text of the release.
 */

const folder = resolve(process.argv[2] ?? '')
const feed = JSON.parse(await readFile(join(folder, 'update.json'), 'utf8'))
const update = feed.releases[0].updateTo
const archive = basename(new URL(update.url).pathname)
const notes = await readFile(join(folder, 'notes.md'), 'utf8').catch(() => 'This release is only a trial.')

const answers = {
  '/latest': () => ({
    tag_name: `v${update.version}`, body: notes, html_url: `${own}/latest`,
    assets: ['update.json', archive].map((name) => ({ name, browser_download_url: `${own}/${name}` })),
  }),
  // Otherwise the app would get the archive from GitHub, where there is none yet.
  '/update.json': () => ({ ...feed, releases: [{ ...feed.releases[0], updateTo: { ...update, url: `${own}/${archive}` } }] }),
}
const server = createServer((request, response) => {
  process.stdout.write(`Asked for ${request.url}\n`)
  const answer = answers[request.url]
  if (answer) response.end(JSON.stringify(answer()))
  // The user may stop the download.
  else if (request.url === `/${archive}`) pipeline(createReadStream(join(folder, archive)), response).catch(() => response.destroy())
  else response.writeHead(404).end()
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const own = `http://127.0.0.1:${server.address().port}`
process.stdout.write(`HiggsFlow ${update.version} is offered to an app that is started with HIGGSFLOW_UPDATES=${own}/latest\n`)
