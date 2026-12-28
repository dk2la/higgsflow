import { readFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { higgsfieldCli } from '../../src/main/higgsfield'
import { emptyFolder, newDataFolder, newProject, openTestCore } from '../core/helper'
import { standIn } from '../standIn'
import { enter, openTestServer } from './helper'

/**
 * An Agent, the core and Higgsfield as they are in the app, put together as `src/main/index.ts` does it. Only the CLI is our stand-in, so
 * what was sent can be counted. `open` opens all of it anew on the same data, as after a restart.
 */
export async function withCli() {
  const cli = await standIn(await emptyFolder())
  const higgsfield = higgsfieldCli(cli, undefined, undefined, { firstPause: 20, longestPause: 100 })
  const [folder, access] = [await newDataFolder(), await emptyFolder()]
  const secrets = new Map<string, string>()
  async function open() {
    const { price, creditsLeft, workspace, upload, addressOf, send, follow, recent } = higgsfield
    const core = await openTestCore(folder, {
      now: Date.now, generator: { price, creditsLeft, workspace, upload, addressOf, send, follow, recent },
      models: { list: higgsfield.listModels, get: higgsfield.getModel }, voices: higgsfield.listVoices,
      fetch: async (address) => new Response(new Uint8Array(await readFile(join(cli.files, basename(new URL(address).pathname))))),
    })
    const server = await openTestServer(core, { folder: access })
    /** The Agent of this name, which has the same secret after a restart. */
    async function agent(name = 'Codex') {
      const secret = secrets.get(name) ?? (await server.connect(name)).secret
      secrets.set(name, secret)
      return enter(server, secret)
    }
    return { core, server, agent, close: async () => { await server.close(); await core.close() } }
  }
  const opened = await open()
  const film = await newProject(opened.core)
  await opened.core.useProject(film.id)
  return {
    ...opened, cli, film, open,
    /** How many Jobs Higgsfield was asked to make. */
    sent: async () => (await cli.calls('generate create')).length,
  }
}
