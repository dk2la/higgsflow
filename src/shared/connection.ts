import type { Snapshot } from './changes'

/** The names of the messages between the main process and the window. */
export const CORE_RUN = 'core:run'
export const CORE_UNDO = 'core:undo'
export const CORE_REDO = 'core:redo'
export const CORE_SNAPSHOT = 'core:snapshot'
export const CORE_CHANGE = 'core:change'
export const CORE_PICTURE = 'core:picture'
export const CORE_USE_PROJECT = 'core:use-project'
export const CORE_REFRESH_MODELS = 'core:refresh-models'
/** Asks the window to send what was typed before it closes, and its answer. */
export const WINDOW_CLOSING = 'window:closing'
export const WINDOW_READY_TO_CLOSE = 'window:ready-to-close'

/** Electron adds words of its own to a rejected message, so a failure is sent as an answer. */
export type SnapshotAnswer = { ok: true; snapshot: Snapshot } | { ok: false; reason: string }
