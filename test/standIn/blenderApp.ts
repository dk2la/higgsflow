import { existsSync } from 'node:fs'
import { mkdir, readFile, rename, rm, symlink, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

/** What one start of it did. */
export interface BlenderStart {
  args: string[]
  pid: number
  /** What the program that started it had open and passed on, besides the usual three. */
  held: string[]
  /** `beside` is what was in the scene already. */
  imported: { with: string; file: string; beside: string[] } | null
  objects: string[]
  /** Each with whether it is kept inside of what the user will save. */
  images: [file: string, packed: boolean][]
  /** What the first undo of the user leads back to. */
  undo?: { message: string; objects: string[] }
  error?: string
  /** `null` while it is open. */
  exit: number | null
}

/** Puts a stand-in for Blender into this folder, as the app the real one is. It needs Python, and never opens a window. */
export async function blenderStandIn(folder: string) {
  const app = join(folder, 'Blender.app')
  const file = join(app, 'Contents', 'MacOS', 'Blender')
  const install = async () => {
    await mkdir(dirname(file), { recursive: true })
    if (!existsSync(file)) await symlink(join(import.meta.dirname, 'Blender'), file)
  }
  await install()
  return {
    app,
    file,
    install,
    remove: () => rm(app, { recursive: true }),
    /** From now on it is of this version, or stays open until a minute has passed. */
    async is(what: { version?: [number, number, number]; staysOpen?: boolean }): Promise<void> {
      const path = join(folder, 'blender-told.json')
      // Never read half written.
      await writeFile(`${path}.new`, JSON.stringify(what))
      await rename(`${path}.new`, path)
    },
    /** What it did at each start so far, oldest first. */
    async starts(): Promise<BlenderStart[]> {
      const lines = await readFile(join(folder, 'blender-starts.jsonl'), 'utf8').catch(() => '')
      return lines.split('\n').filter(Boolean).map((line) => JSON.parse(line) as BlenderStart)
    },
  }
}
