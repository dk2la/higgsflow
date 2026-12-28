import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { createServer, type IncomingHttpHeaders, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'

type Answer = (response: ServerResponse) => void
const json = (value: unknown): Answer => (response) => { response.setHeader('content-type', 'application/json').end(JSON.stringify(value)) }

/**
 * Stands in for the releases at GitHub, at this computer only. It writes down every request, and gives everybody a cookie, as
 * GitHub does.
 */
export async function releasesStandIn() {
  const requests: { path: string; headers: IncomingHttpHeaders }[] = []
  const answers = new Map<string, Answer>()
  const server = createServer(({ url, headers }, response) => {
    requests.push({ path: url!, headers })
    response.setHeader('set-cookie', 'visitor=somebody; Max-Age=31536000')
    const answer = answers.get(url!)
    if (answer) answer(response)
    else response.writeHead(404).end('{}')
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const own = `http://127.0.0.1:${(server.address() as AddressInfo).port}`

  return {
    /** Where the newest release is told, for `HIGGSFLOW_UPDATES`. */
    address: `${own}/latest`,
    requests,
    /** What this path answers from now on, or with `null` that nothing is there. */
    answer: (path: string, answer: Answer | null) => { if (answer) answers.set(path, answer); else answers.delete(path) },
    /**
     * Publishes a release with this archive, and with files of these names, for Macs that have at least this macOS. In the walk on Linux
     * the app gets the number of that system, which is lower than that of any Mac today.
     */
    publish(version: string, {
      news = '', macOS = '1.0', archive = Buffer.from(`HiggsFlow ${version}`) as Buffer, assets = [`HiggsFlow-${version}-apple-silicon.zip`, 'update.json'],
    } = {}) {
      const name = `HiggsFlow-${version}-apple-silicon.zip`
      answers.set('/latest', json({
        tag_name: `v${version}`, name: `v${version}`, body: news, html_url: `${own}/v${version}`, draft: false, prerelease: false,
        assets: assets.map((each) => ({ name: each, browser_download_url: `${own}/${version}/${each}` })),
      }))
      const about = { version, name: `HiggsFlow ${version}`, url: `${own}/${version}/${name}`, sha256: createHash('sha256').update(archive).digest('hex'), size: archive.length, minimumSystemVersion: macOS }
      answers.set(`/${version}/update.json`, json({ currentRelease: version, releases: [{ version, updateTo: about }] }))
      answers.set(`/${version}/${name}`, (response) => response.setHeader('content-type', 'application/zip').end(archive))
      return { archivePath: `/${version}/${name}`, feedPath: `/${version}/update.json` }
    },
    async close() {
      server.closeAllConnections()
      server.close()
      await once(server, 'close')
    },
  }
}
export type ReleasesStandIn = Awaited<ReturnType<typeof releasesStandIn>>
