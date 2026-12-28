import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { attempt, run } from './run.mjs'

/**
 * `node build/draft.mjs v1.2.0 <folder>` attaches the files in the folder to a draft of the GitHub Release for this tag. It never
 * publishes one, and never changes one that is published: from then on it is offered to every user.
 */

const [tag, folder] = process.argv.slice(2)
const names = (await readdir(folder)).sort()
const files = names.map((name) => resolve(folder, name))

/**
 * What people read before they download. `test/packed/bundle.test.ts` compares the version of macOS with the app. An app that is
 * installed already shows only what comes after the heading: `src/main/updates.ts`.
 */
const intro = `**For Macs with Apple silicon (M1 or newer) and macOS 13 or newer.** Intel Macs are not supported.

Download \`${names.find((name) => name.endsWith('.dmg'))}\`, open it, and drag HiggsFlow to Applications. The other files are for updates of the app.

## What is new
`

/** The description of the pull request that was merged into `master` with this commit. */
async function releasePullRequest() {
  const commit = await run('git', ['rev-parse', 'HEAD'])
  const pulls = JSON.parse(await run('gh', ['api', `repos/{owner}/{repo}/commits/${commit}/pulls`]))
  return pulls.find(({ base, merge_commit_sha: merged }) => base.ref === 'master' && merged === commit)?.body ?? ''
}

const there = await attempt('gh', ['release', 'view', tag, '--json', 'isDraft'])
if (there.ok) {
  if (!JSON.parse(there.printed).isDraft) throw new Error(`${tag} is published already. Its files stay as they are.`)
  await run('gh', ['release', 'upload', tag, '--clobber', ...files])
} else {
  if (there.said !== 'release not found') throw new Error(`GitHub did not say whether there is a release: ${there.said}`)
  const temporary = await mkdtemp(join(tmpdir(), 'higgsflow-notes-'))
  try {
    const notes = join(temporary, 'notes.md')
    await writeFile(notes, `${intro}\n${await releasePullRequest()}\n`)
    await run('gh', ['release', 'create', tag, '--draft', '--verify-tag', '--title', tag, '--notes-file', notes, ...files])
  } finally {
    await rm(temporary, { recursive: true, force: true })
  }
}
process.stdout.write(`The draft of ${tag} has ${names.join(', ')}.\n`)
