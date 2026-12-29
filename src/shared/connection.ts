import type { AgentAccess, ConnectedAgent } from './agents'
import type { Snapshot } from './changes'
import type { Frame } from './media'
import type { PictureSize, View3d } from './view3d'

/** The names of the messages between the main process and the window. */
export const CORE_RUN = 'core:run'
export const CORE_UNDO = 'core:undo'
export const CORE_REDO = 'core:redo'
export const CORE_PART_TO_UNDO = 'core:part-to-undo'
export const CORE_UNDO_PART = 'core:undo-part'
export const CORE_SNAPSHOT = 'core:snapshot'
export const CORE_CHANGE = 'core:change'
export const CORE_ACTIVITY = 'core:activity'
export const CORE_PRICE = 'core:price'
export const CORE_OFFER = 'core:offer'
export const CORE_LOOK_FOR_JOBS = 'core:look-for-jobs'
export const CORE_MISSING_FILES = 'core:missing-files'
export const CORE_USE_PROJECT = 'core:use-project'
export const CORE_REFRESH_MODELS = 'core:refresh-models'
export const CORE_REFRESH_VOICES = 'core:refresh-voices'
export const CORE_IMPORT_PROTOTYPE = 'core:import-prototype'
/** Tells main which file of their own the user gave to the window. Only such a file may be added. */
export const FILES_CHOSEN = 'files:chosen'
export const FILES_SHOW = 'files:show'
/** Imports the file of a Result into Blender. The answer comes once Blender is closed. */
export const BLENDER_OPEN = 'blender:open'
/** Asks the user for a Project file, in a dialog of the Mac. */
export const FILES_CHOOSE = 'files:choose'
/** Tells the window that the user opened Project files in Finder. It then takes them, which it also tries by itself at its start. */
export const FILES_OPENED = 'files:opened'
export const FILES_TAKE_OPENED = 'files:take-opened'
/** What the window made of the file of a Result to show it, such as the still picture of a video. Kept apart from the user's data. */
export const PREVIEW_LOOK = 'preview:look'
export const PREVIEW_KEEP = 'preview:keep'
export interface KeptPreview {
  /** How the file is now. Another text as soon as the user changed it in another program. */
  version: string
  /** Of what is kept for the file as it is now, in bytes. `null` if nothing is. It is at `previewUrl`. */
  size: number | null
}
export const PROGRAMS_FIND = 'programs:find'
export const PROGRAMS_LOOK_AGAIN = 'programs:look-again'
/** Asks the user where a program is, in a dialog of the Mac. */
export const PROGRAMS_CHOOSE = 'programs:choose'
/** Forgets the place the user chose. */
export const PROGRAMS_FORGET = 'programs:forget'
export const PROGRAMS_GONE = 'programs:gone'
export const HIGGSFIELD_STATE = 'higgsfield:state'
export const HIGGSFIELD_SIGN_IN = 'higgsfield:sign-in'
export const HIGGSFIELD_STOP_SIGNING_IN = 'higgsfield:stop-signing-in'
export const HIGGSFIELD_CHOOSE_WORKSPACE = 'higgsfield:choose-workspace'
/** Tells the window that the user wants to set up Higgsfield, from the menu of the Mac. */
export const HIGGSFIELD_SET_UP = 'higgsfield:set-up'
/** Whether the user was neither led through the first start yet nor skipped it. */
export const FIRST_START_IS_DUE = 'first-start:is-due'
export const FIRST_START_END = 'first-start:end'
/** Asks the window for pictures of what only it can show. The answer comes through the port that goes along. */
export const PICTURES_DRAW = 'pictures:draw'
/** Hands over a note about an error in the window. */
export const ERRORS_KEEP = 'errors:keep'
/** Shows the file with the notes about errors in Finder. */
export const ERRORS_SHOW = 'errors:show'
export const CHAT_CONVERSATIONS = 'chat:conversations'
export const CHAT_MESSAGES = 'chat:messages'
export const CHAT_SEND = 'chat:send'
/** Sends the newest message once more, if it got no whole answer. */
export const CHAT_AGAIN = 'chat:again'
export const CHAT_STOP = 'chat:stop'
export const CHAT_SIGN_IN = 'chat:sign-in'
/** Asks from which messages of a conversation something can be undone. */
export const CHAT_UNDOABLE = 'chat:undoable'
/** Tells the window a message that is new or different. */
export const CHAT_CHANGE = 'chat:change'
/** Opens a page in the user's browser. */
export const LINK_OPEN = 'link:open'
export const UPDATES_STATE = 'updates:state'
/** Tells the window what is different now. */
export const UPDATES_CHANGE = 'updates:change'
/** Asks the window to show the version and what is known about newer ones. */
export const UPDATES_SHOW = 'updates:show'
export const UPDATES_LOOK = 'updates:look'
export const UPDATES_LOOK_BY_ITSELF = 'updates:look-by-itself'
export const UPDATES_INSTALL = 'updates:install'
export const UPDATES_RESTART = 'updates:restart'
export const UPDATES_STOP = 'updates:stop'
/** Asks the window to send what was typed before it closes, and its answer. */
export const WINDOW_CLOSING = 'window:closing'
export const WINDOW_READY_TO_CLOSE = 'window:ready-to-close'

/** The Result whose file to show in Finder, or the Project whose folder. */
export type FileToShow = { resultId: string; projectId?: never } | { projectId: string; resultId?: never }

/** With the name of a Project, where to export it to. Without, a file to import. */
export type FileToChoose = { exportOf?: string }

/** As `Pictures` in the core says: the frames of a video Result at these moments, or a 3D Result from each of these sides. */
export type PicturesToDraw = { resultId: string } & ({ moments: number[] } | { views: View3d[]; size: PictureSize })
/** A frame of a video, or the content of a PNG file. */
export type DrawnPicture = Frame | Uint8Array
/** With a sentence for the user if there are none. */
export type DrawnPictures = { ok: true; pictures: DrawnPicture[] } | { ok: false; reason: string }

/** The app's own protocol, through which the window gets the files of Results and what is kept to show them, the examples of voices and pictures of found Jobs. */
export const MEDIA_SCHEME = 'higgsflow-media'
/**
 * The file of a Result, or with a name one of its files as they call each other (`nameAmongParts`). With the names, addresses
 * lead from one to the next: what the file at `mediaUrl(id, 'scene.gltf')` calls "textures/wood.png" is at `mediaUrl(id, 'textures/wood.png')`.
 */
export const mediaUrl = (resultId: string, name?: string): string =>
  `${MEDIA_SCHEME}://result/${[resultId, ...(name?.split('/') ?? [])].map(encodeURIComponent).join('/')}`
/**
 * The same for an element that plays it. The browser keeps what it read from an address for minutes, and the user may have changed the
 * file in another program since. So this one is another each time.
 */
export const freshUrl = (resultId: string): string => `${mediaUrl(resultId)}?${Date.now()}`
/** The same for a file that has this version, which the browser may take again from what it read. */
export const versionUrl = (resultId: string, version: string): string => `${mediaUrl(resultId)}?${encodeURIComponent(version)}`
/** What is kept to show a Result whose file has this version. */
export const previewUrl = (resultId: string, version: string): string => `${MEDIA_SCHEME}://preview/${[resultId, version].map(encodeURIComponent).join('/')}`
export const exampleUrl = (voiceId: string): string => `${MEDIA_SCHEME}://voice/${encodeURIComponent(voiceId)}`
/** The picture of a `FoundJob`. */
export const foundUrl = (higgsfieldId: string): string => `${MEDIA_SCHEME}://job/${encodeURIComponent(higgsfieldId)}`

/** `null` if the address does not name a Result. */
export function resultInUrl(url: string): { id: string; name?: string } | null {
  const [id, ...name] = partsOf(url, 'result') ?? []
  return id === undefined ? null : { id, ...(name.length && { name: name.join('/') }) }
}
/** The id of what the address is about. `null` if that is something else. */
export const idInUrl = (url: string, what: 'voice' | 'job'): string | null => partsOf(url, what)?.[0] ?? null
/** `null` if the address is not one of `previewUrl`. */
export function previewInUrl(url: string): { id: string; version: string } | null {
  const [id, version] = partsOf(url, 'preview') ?? []
  return id === undefined || version === undefined ? null : { id, version }
}

/** What comes after `what` in an address. `null` if it is about something else, or cannot be read. */
function partsOf(url: string, what: string): string[] | null {
  const { host, pathname } = new URL(url)
  if (host !== what) return null
  try {
    return pathname.slice(1).split('/').map(decodeURIComponent)
  } catch {
    return null
  }
}

/** Electron adds words of its own to a rejected message, so a failure is sent as an answer. */
export type SnapshotAnswer = { ok: true; snapshot: Snapshot } | { ok: false; reason: string }

export const AGENTS_ACCESS = 'agents:access'
export const AGENTS_CONNECT = 'agents:connect'
export const AGENTS_REMOVE = 'agents:remove'
export const AGENTS_STOP = 'agents:stop'
export const AGENTS_LET_CONTINUE = 'agents:let-continue'
export const AGENTS_LISTEN = 'agents:listen'
export const AGENTS_USE_ANOTHER_PORT = 'agents:use-another-port'
/** Tells the window that an Agent asks for something, or has its answer. */
export const AGENTS_AT_WORK = 'agents:at-work'
export const TEXT_COPY = 'text:copy'

/** Asks for what waits for the user now. It comes as an `APPROVALS_CHANGE`, so that it cannot arrive after something newer. */
export const APPROVALS_FOLLOW = 'approvals:follow'
/** Tells the window all that Agents ask the user for, each time something about it is different. */
export const APPROVALS_CHANGE = 'approvals:change'
export const APPROVALS_APPROVE = 'approvals:approve'
export const APPROVALS_DECLINE = 'approvals:decline'
/** The user clicked on the notification about one of them. */
export const APPROVALS_SHOW = 'approvals:show'

/** How things stand with the Agents after what was asked, or why it was not done. */
export type AgentsAnswer = { ok: true; access: AgentAccess } | { ok: false; reason: string }
/** With the Agent that was let in and its secret, which is given only here. */
export type ConnectAnswer = { ok: true; access: AgentAccess; agent: ConnectedAgent; secret: string } | { ok: false; reason: string }

export const DATA_PROBLEM = 'data:problem'
export const DATA_RESTORE = 'data:restore'
export const APP_QUIT = 'app:quit'

/** Why the data is not open. */
export interface DataProblem {
  reason: string
  /** The time of the backup the user may restore. */
  backup: number | null
}
