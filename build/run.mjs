import { spawn } from 'node:child_process'

/** Runs a program, which may fail. `said` is all it wrote, `printed` only what it wrote to its standard output. */
export function attempt(program, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(program, args, { stdio: ['ignore', 'pipe', 'pipe'] })
    let said = ''
    let printed = ''
    child.stdout.setEncoding('utf8').on('data', (text) => { said += text; printed += text })
    child.stderr.setEncoding('utf8').on('data', (text) => { said += text })
    child.on('error', reject)
    child.on('close', (code) => resolve({ ok: code === 0, said: said.trim(), printed: printed.trim() }))
  })
}

/** Runs a program that has to succeed, and gives what it printed. Its arguments may hold a password, so a failure names only the first of them. */
export async function run(program, args) {
  const { ok, said, printed } = await attempt(program, args)
  if (!ok) throw new Error(`${program} ${args[0]} failed: ${said}`)
  return printed
}
