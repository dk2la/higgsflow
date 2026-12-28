import { execFileSync, spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

/**
 * `node build/releaseTag.mjs v1.2.0` refuses a tag that no release may begin with. It looks at what is checked out, and needs the
 * whole history with `origin/master`.
 */

const refuse = (reason) => {
  process.stderr.write(`${reason}\n`)
  process.exit(1)
}

const tag = process.argv[2] ?? ''
const { version } = JSON.parse(readFileSync('package.json', 'utf8'))
if (tag !== `v${version}`) refuse(`The tag is "${tag}", but package.json has version ${version}, whose tag is "v${version}".`)

// Fails by itself when there is no such branch, which would look like a commit that is not on it.
execFileSync('git', ['rev-parse', '--quiet', '--verify', 'origin/master'], { stdio: ['ignore', 'ignore', 'inherit'] })
if (spawnSync('git', ['merge-base', '--is-ancestor', 'HEAD', 'origin/master']).status !== 0) {
  refuse(`${tag} is not on master. Only what was merged into master is released.`)
}
process.stdout.write(`${tag} fits the version in package.json and is on master.\n`)
