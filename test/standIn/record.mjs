/**
 * Records what Higgsfield's real CLI answers, for the stand-in to play.
 *
 *   node test/standIn/record.mjs model get z_image    records one answer
 *   node test/standIn/record.mjs                      records all of them again; `git diff` then shows what changed
 *
 * It only runs what spends and uploads nothing and says nothing about the account.
 */
import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const ALLOWED = [/^version$/, /^model (list|get \S+)$/, /^workflow (list|get \S+)$/, /^generate cost /]
const answers = join(import.meta.dirname, 'answers')

function record(args) {
  const firstFlag = args.findIndex((arg) => arg.startsWith('--'))
  const command = (firstFlag < 0 ? args : args.slice(0, firstFlag)).join(' ')
  if (!ALLOWED.some((allowed) => allowed.test(command))) {
    throw new Error(`"${command}" is not recorded: it could spend Credits or say something about the account. Write its answer by hand, with made-up values.`)
  }
  // Even asking for a price reads or uploads a file that is named.
  const file = args.find((arg) => /^(--[\w-]+=)?@/.test(arg) || existsSync(arg.replace(/^--[\w-]+=/, '')))
  if (file) throw new Error(`"${file}" is a file, which the CLI would send to Higgsfield. Use a made-up UUID.`)

  const { status, stdout, stderr, error } = spawnSync('higgsfield', [...args, '--json'], { input: '', encoding: 'utf8', timeout: 30_000 })
  if (error || status !== 0) throw new Error(`higgsfield ${args.join(' ')}: ${error?.message ?? stderr}`)
  const answer = /^\s*[[{]/.test(stdout) ? { json: JSON.parse(stdout) } : { stdout }
  const name = `${command.replaceAll(' ', '-')}.json`
  writeFileSync(join(answers, name), `${JSON.stringify({ recorded: args, ...answer }, null, 2)}\n`)
  console.log(name)
}

const asked = process.argv.slice(2)
if (asked.length) record(asked)
else {
  for (const name of readdirSync(answers)) {
    const { recorded } = JSON.parse(readFileSync(join(answers, name), 'utf8'))
    if (recorded) record(recorded)
  }
}
