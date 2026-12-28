import { appendFileSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import type { ErrorNote } from '../shared/errorNotes'

/** In bytes. Small enough to send by mail. */
const LARGEST_FILE = 256 * 1024
/** In characters. */
const LONGEST_NOTE = 8000
/** The same note is written once in this time, or one that comes every second would soon be the only one. */
const QUIET_MS = 10 * 60_000

const HEAD = `What went wrong in HiggsFlow, the newest last. HiggsFlow sends this file to nobody.
It holds no prompts, no names, no secrets and nothing that other programs said.
`

export interface ErrorFile {
  /** Never fails. */
  add(note: ErrorNote): void
  /** What Finder can show: the file, made now if nothing went wrong yet, or its folder if that is not possible. */
  toShow(): string
}

/**
 * The file with the notes about errors. `about` says which version of the app writes them, and on what. It writes at once and not
 * in the background, because the app may be about to end.
 */
export function errorFile(path: string, about: string, now: () => number = Date.now): ErrorFile {
  /** When each note was written last, and how often it was left out since. */
  const recent = new Map<ErrorNote, { at: number; leftOut: number }>()

  /** Starts the file, or leaves out the older half of it when it would become too large. */
  function makeRoom(size: number): void {
    const present = statSync(path, { throwIfNoEntry: false })?.size
    if (present === undefined) {
      mkdirSync(dirname(path), { recursive: true })
      writeFileSync(path, HEAD)
    } else if (present + size > LARGEST_FILE) {
      const newer = readFileSync(path).subarray(-LARGEST_FILE / 2).toString()
      // From where a note begins.
      writeFileSync(`${path}.new`, HEAD + newer.slice(newer.indexOf('\n\n') + 1))
      renameSync(`${path}.new`, path)
    }
  }

  return {
    add(note) {
      const at = now()
      const before = recent.get(note)
      if (before && at - before.at < QUIET_MS) {
        before.leftOut++
        return
      }
      const again = before?.leftOut ? `  again ${before.leftOut} times since it was last noted here\n` : ''
      const text = Buffer.from(`\n${new Date(at).toISOString()} · ${about}\n${note.slice(0, LONGEST_NOTE)}\n${again}`)
      try {
        makeRoom(text.length)
        appendFileSync(path, text)
      } catch {
        // The disk may be full, which can be what the note is about.
        return
      }
      if (recent.size >= 100) recent.clear()
      recent.set(note, { at, leftOut: 0 })
    },
    toShow() {
      try {
        makeRoom(0)
        return path
      } catch {
        return dirname(path)
      }
    },
  }
}
