import type { Snapshot } from './changes'

/** The names of the messages between the main process and the window. */
export const CORE_RUN = 'core:run'
export const CORE_SNAPSHOT = 'core:snapshot'
export const CORE_CHANGE = 'core:change'

/** Electron adds words of its own to a rejected message, so a failure is sent as an answer. */
export type SnapshotAnswer = { ok: true; snapshot: Snapshot } | { ok: false; reason: string }
