// What HiggsFlow's stand-ins for the Agents' programs have in common. They reach nobody and use nobody's plan.
import { appendFileSync, existsSync, readdirSync, readFileSync, writeSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'

/** A test links the program into a folder of its own. What the test told it is there, and so is how it was started. */
const folder = dirname(process.argv[1])

/** In two halves, because the real ones do not write whole lines, or even whole letters, either. */
export async function print(text) {
  const bytes = Buffer.from(text)
  const half = Math.ceil(bytes.length / 2)
  writeSync(1, bytes.subarray(0, half))
  await pause(1)
  writeSync(1, bytes.subarray(half))
}
export const printLine = (line) => print(`${JSON.stringify(line)}\n`)
export const printError = (text) => writeSync(2, text)

/** For the program with this name. */
export function standInFor(name) {
  /** What the test told it, or `null`. */
  const told = (what) => {
    const path = join(folder, `${name}-${what}.json`)
    return existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : null
  }
  const recorded = (stream) =>
    readFileSync(join(import.meta.dirname, `${name}-streams`, `${stream}.jsonl`), 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line))

  let client
  let used = 0
  /** What the last tool answered, for a step that needs something of it: "$approval.id" stands for that id. */
  let answered = {}
  const filledIn = (value) => {
    if (typeof value === 'string' && value.startsWith('$')) return value.slice(1).split('.').reduce((inside, each) => inside[each], answered)
    if (Array.isArray(value)) return value.map(filledIn)
    return value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([each, inside]) => [each, filledIn(inside)])) : value
  }

  return {
    told,
    recorded,
    /** Notes how it was started, for the test. */
    noteStart(start) {
      appendFileSync(join(folder, `${name}-starts.jsonl`), `${JSON.stringify({
        ...start, args: process.argv.slice(2), secret: process.env.HIGGSFLOW_SECRET, pid: process.pid, folder: process.cwd(), files: readdirSync('.'),
        variables: Object.keys(process.env),
      })}\n`)
      // The exit code of a program that is asked to end.
      process.on('SIGTERM', () => process.exit(143))
      // So that no test leaves it behind.
      setTimeout(() => process.exit(70), 60_000).unref()
    },
    /**
     * Does one thing after the other. `lineOf` makes a line fit how the program was started. A tool of HiggsFlow is really used:
     * `connection` says how the program was told to reach it, and `begins` and `ends` are the lines the real one prints for that.
     */
    async play(steps, { lineOf, connection, begins, ends }) {
      /** Connects like the real one: with what it was started with, and nothing a test knows beside it. */
      const connected = async () => {
        if (client) return client
        const { Client, StreamableHTTPClientTransport } = await import('@modelcontextprotocol/client')
        const { url, headers, version } = connection()
        client = new Client({ name, version })
        await client.connect(new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers } }))
        return client
      }
      for (const step of steps) {
        if (step.type) await printLine(lineOf(step))
        else if ('uses' in step) {
          const [number, input] = [++used, filledIn(step.input)]
          await printLine(begins(number, step.uses, input))
          const answer = await (await connected()).callTool({ name: step.uses, arguments: input })
          if (!answer.isError && answer.content[0]?.type === 'text') answered = JSON.parse(answer.content[0].text)
          await printLine(ends(number, step.uses, input, answer))
        } else if ('print' in step) await print(step.print)
        else if ('error' in step) printError(step.error)
        else if ('waitFor' in step) while (!existsSync(join(folder, `${name}-may-${step.waitFor}`))) await pause(10)
        else if ('exit' in step) process.exit(step.exit)
        else if ('hangs' in step) {
          // Nor does it end when it is asked to.
          process.removeAllListeners('SIGTERM').on('SIGTERM', () => {})
          await pause(60_000)
        }
      }
      await client?.close()
    },
  }
}
