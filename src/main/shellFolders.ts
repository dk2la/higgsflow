import { spawn } from 'node:child_process'
import { delimiter, isAbsolute } from 'node:path'

/** More than any start file has to say. */
const LONGEST_ANSWER = 1024 * 1024

/**
 * Asks the user's shell in which folders it looks for programs. Most people add theirs in a start file of the shell, which an
 * app opened from Finder knows nothing of. The answer is empty if the shell gave none within `timeLimit`, in milliseconds.
 */
export function askShell(shell: string, timeLimit: number): Promise<string[]> {
  return new Promise((resolve) => {
    // Start files may print whatever they like, so the answer stands between two marks.
    const mark = `higgsflow-${crypto.randomUUID()}`
    // As in a new terminal window, or some start files are not read. In a group of its own it does not touch the terminal the app
    // may have been started from, and can be ended with everything it started.
    const child = spawn(shell, ['-ilc', `/bin/echo ${mark}; /usr/bin/printenv PATH; /bin/echo ${mark}`], {
      detached: true, stdio: ['ignore', 'pipe', 'ignore'],
    })
    let said = ''
    const giveUp = () => {
      if (child.pid !== undefined && child.exitCode === null && child.signalCode === null) {
        try {
          // An interactive shell ignores being asked to end.
          process.kill(-child.pid, 'SIGKILL')
        } catch {
          // It ended this moment.
        }
      }
      child.stdout.destroy()
      resolve([])
    }
    const limit = setTimeout(giveUp, timeLimit)
    child.stdout.setEncoding('utf8').on('data', (text: string) => {
      said += text
      const [, answer, after] = said.split(mark)
      // What a start file left running can keep the output open, so nobody waits for its end.
      if (after !== undefined) resolve(answer!.trim().split(delimiter).filter((folder) => isAbsolute(folder)))
      else if (said.length > LONGEST_ANSWER) giveUp()
    })
    // Without an answer by then there is none. After an answer this changes nothing.
    const end = () => { clearTimeout(limit); resolve([]) }
    child.on('error', end)
    child.on('close', end)
  })
}
