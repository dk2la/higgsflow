/** A version of HiggsFlow that is newer than the one that runs. */
export interface Release {
  version: string
  /** What is new in it, in Markdown. Whoever may write to the repository wrote it, so it is only shown. */
  news: string
  /** Its page at GitHub, where it can also be downloaded by hand. */
  page: string
}

/**
 * How far the app is with the newer version. Looking for one, downloading it, checking who made it, ready to take the place of
 * this one when the app ends, and waiting for the moment to end it.
 */
export type UpdateStep = 'none' | 'looking' | 'downloading' | 'checking' | 'ready' | 'waiting'

/** What is known about newer versions. */
export interface UpdateState {
  /** The version that runs. */
  version: string
  /** This copy has no certificate, because it was made from the source. It never looks for another one. */
  fromSource: boolean
  /** Whether it looks by itself, at start and once a day. */
  looksByItself: boolean
  /** When it asked for the newest version last and was told, since the app was started. */
  lookedAt: number | null
  /** The newest version, if it is newer than this one. */
  release: Release | null
  step: UpdateStep
  /** How much of it is there while it is downloaded, from 0 to 1. */
  downloaded: number
  /** Why what the user asked for did not work. */
  problem: string | null
}
