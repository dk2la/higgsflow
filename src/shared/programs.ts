/** The programs of others that HiggsFlow starts, as the user knows them. */
export const PROGRAM_NAMES = { higgsfield: 'Higgsfield’s CLI', claude: 'Claude Code', codex: 'Codex', blender: 'Blender' } as const

export type ProgramId = keyof typeof PROGRAM_NAMES
export const PROGRAM_IDS = Object.keys(PROGRAM_NAMES) as ProgramId[]

export interface ProgramPlace {
  /** Where it is, or `null` if it was not found. */
  path: string | null
  /** The place the user chose. If there is no `path`, nothing is there any more. */
  chosen: string | null
}
