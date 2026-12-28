/** What can stand between the app and Higgsfield, in the order in which it is put right, with a few words for the user. */
export const PROBLEM_NAMES = {
  'no-cli': 'Higgsfield’s CLI is missing',
  /** It is not where the user chose it any more. */
  'cli-moved': 'Higgsfield’s CLI was moved',
  'too-old': 'Higgsfield’s CLI is too old',
  'signed-out': 'Signed out of Higgsfield',
  'no-workspace': 'No workspace chosen',
  'no-connection': 'No connection to Higgsfield',
  other: 'Higgsfield reports a problem',
} as const

export interface HiggsfieldProblem {
  kind: keyof typeof PROBLEM_NAMES
  /** What was said about it, by Higgsfield or by the part of the app that looks for the CLI. */
  words: string
}

/** What Higgsfield takes the Credits from. The user chooses one of theirs, and Higgsfield's CLI remembers it. */
export interface Workspace {
  id: string
  /** Not every one has a name. */
  name: string | null
  plan: string | null
  /** What is left in it, or `null` if Higgsfield did not say. */
  credits: number | null
  chosen: boolean
}

/** How things stand with Higgsfield. */
export interface HiggsfieldState {
  /** The first thing to put right, or `null` if the app can generate. */
  problem: HiggsfieldProblem | null
  /** That of the CLI, or `null` if it did not say. */
  version: string | null
  /** Set when HiggsFlow was not tested with this version. It may still work. */
  untested: 'older' | 'newer' | null
  /** Empty unless Higgsfield answered. */
  workspaces: Workspace[]
}
