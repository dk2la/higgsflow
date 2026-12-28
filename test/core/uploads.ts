import { basename } from 'node:path'
import { UnknownFile, type Core, type CoreOptions } from '../../src/core'
import { creditsUsed } from '../../src/shared/runs'
import { newDataFolder, newProject, openTestCore, testGenerator } from './helper'

/** For tests of how the files of Assets reach Higgsfield, which needs them for a Run. */

export const jobsOf = async (core: Core) => (await core.snapshot()).rows.jobs
export const statesOf = async (core: Core) => (await jobsOf(core)).map(({ state }) => state)
/** The Credits that count as used, in all Projects. */
export const usedIn = async (core: Core) => { const { rows } = await core.snapshot(); return creditsUsed(rows.runs, rows.jobs) }
export const names = (paths: string[]) => paths.map((path) => basename(path))
/** What Higgsfield says to a Job whose file it does not know. */
export const notFound = () => Promise.reject(new UnknownFile('Image input not found'))

/** A Project with a Node, Scene, that has a picture of the user's own in a Port. */
export async function scene(options: CoreOptions = {}) {
  const folder = await newDataFolder()
  const fake = testGenerator()
  const core = await openTestCore(folder, { generator: fake.generator, ...options })
  const film = await newProject(core)
  const id = await film.add('image', 'Scene', 'in the snow')
  const own = await film.picture(id, 'me.png', 'image_references')
  return { fake, core, film, id, own, folder }
}

/** Uploads go on until the test ends them. */
export function slowUpload(fake: ReturnType<typeof testGenerator>) {
  const ends: ((id: string) => void)[] = []
  fake.answers.upload = (_path, signal) => new Promise((resolve, reject) => {
    ends.push(resolve)
    signal.addEventListener('abort', () => reject(new Error('The CLI was ended')))
  })
  return ends
}
