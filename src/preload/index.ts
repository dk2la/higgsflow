import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { AskedAction } from '../core/actions'
import type { AgentAccess } from '../shared/agents'
import type { Answered, Approval } from '../shared/approvals'
import type { Change, MissingFiles, Outcome, Part, PartAnswer, PartOutcome, ShownEntry, Snapshot } from '../shared/changes'
import type { ChatMessage, ChatProgram, ListedConversation, SentNode, SignIn } from '../shared/chat'
import type { Price } from '../shared/credits'
import {
  AGENTS_ACCESS,
  AGENTS_AT_WORK,
  AGENTS_CONNECT,
  AGENTS_LET_CONTINUE,
  AGENTS_LISTEN,
  AGENTS_REMOVE,
  AGENTS_STOP,
  AGENTS_USE_ANOTHER_PORT,
  APP_QUIT,
  APPROVALS_APPROVE,
  APPROVALS_CHANGE,
  APPROVALS_DECLINE,
  APPROVALS_FOLLOW,
  APPROVALS_SHOW,
  BLENDER_OPEN,
  CHAT_AGAIN,
  CHAT_CHANGE,
  CHAT_CONVERSATIONS,
  CHAT_MESSAGES,
  CHAT_SEND,
  CHAT_SIGN_IN,
  CHAT_STOP,
  CHAT_UNDOABLE,
  CORE_ACTIVITY,
  CORE_CHANGE,
  CORE_IMPORT_PROTOTYPE,
  CORE_LOOK_FOR_JOBS,
  CORE_MISSING_FILES,
  CORE_OFFER,
  CORE_PART_TO_UNDO,
  CORE_PRICE,
  CORE_REDO,
  CORE_REFRESH_MODELS,
  CORE_REFRESH_VOICES,
  CORE_RUN,
  CORE_SNAPSHOT,
  CORE_UNDO,
  CORE_UNDO_PART,
  CORE_USE_PROJECT,
  DATA_PROBLEM,
  DATA_RESTORE,
  ERRORS_KEEP,
  ERRORS_SHOW,
  FILES_CHOOSE,
  FILES_CHOSEN,
  FILES_OPENED,
  FILES_SHOW,
  FILES_TAKE_OPENED,
  FIRST_START_END,
  FIRST_START_IS_DUE,
  HIGGSFIELD_CHOOSE_WORKSPACE,
  HIGGSFIELD_SET_UP,
  HIGGSFIELD_SIGN_IN,
  HIGGSFIELD_STATE,
  HIGGSFIELD_STOP_SIGNING_IN,
  LINK_OPEN,
  PICTURES_DRAW,
  PREVIEW_KEEP,
  PREVIEW_READ,
  PROGRAMS_CHOOSE,
  PROGRAMS_FIND,
  PROGRAMS_FORGET,
  PROGRAMS_GONE,
  PROGRAMS_LOOK_AGAIN,
  TEXT_COPY,
  UPDATES_CHANGE,
  UPDATES_INSTALL,
  UPDATES_LOOK,
  UPDATES_LOOK_BY_ITSELF,
  UPDATES_RESTART,
  UPDATES_SHOW,
  UPDATES_STATE,
  UPDATES_STOP,
  WINDOW_CLOSING,
  WINDOW_READY_TO_CLOSE,
  type AgentsAnswer,
  type ConnectAnswer,
  type DataProblem,
  type DrawnPictures,
  type FileToChoose,
  type FileToShow,
  type PicturesToDraw,
  type SnapshotAnswer,
} from '../shared/connection'
import type { ErrorNote } from '../shared/errorNotes'
import type { FoundJobs } from '../shared/foundJobs'
import type { HiggsfieldState } from '../shared/higgsfield'
import type { ProgramId, ProgramPlace } from '../shared/programs'
import type { Offer, OfferAsked } from '../shared/resultRuns'
import type { UpdateState } from '../shared/updates'

const api = {
  /** Answers when it is clear whether the data opens. `null` if it does. */
  dataProblem: (): Promise<DataProblem | null> => ipcRenderer.invoke(DATA_PROBLEM),
  /** Restores the backup named in the problem and opens the data. Answers like `dataProblem`. */
  restoreBackup: (): Promise<DataProblem | null> => ipcRenderer.invoke(DATA_RESTORE),
  quit: (): Promise<void> => ipcRenderer.invoke(APP_QUIT),
  /** Does several Actions as one. */
  run: (asked: AskedAction[]): Promise<Outcome> => ipcRenderer.invoke(CORE_RUN, asked),
  /** `seen` is the id of the step that was named to the user. */
  undo: (projectId: string | null, seen: number): Promise<Outcome> => ipcRenderer.invoke(CORE_UNDO, projectId, seen),
  redo: (projectId: string | null): Promise<Outcome> => ipcRenderer.invoke(CORE_REDO, projectId),
  /** What undoing a part would do now. Changes nothing. */
  partToUndo: (part: Part): Promise<PartAnswer> => ipcRenderer.invoke(CORE_PART_TO_UNDO, part),
  /** Undoes it, if that is still what the user has `seen`. */
  undoPart: (part: Part, seen: string): Promise<PartOutcome> => ipcRenderer.invoke(CORE_UNDO_PART, part, seen),
  snapshot: async (): Promise<Snapshot> => {
    const answer: SnapshotAnswer = await ipcRenderer.invoke(CORE_SNAPSHOT)
    if (!answer.ok) throw new Error(answer.reason)
    return answer.snapshot
  },
  /** Returns a function that stops listening. */
  onChange: (listener: (change: Change) => void): (() => void) => {
    const hear = (_event: unknown, change: Change) => listener(change)
    ipcRenderer.on(CORE_CHANGE, hear)
    return () => ipcRenderer.removeListener(CORE_CHANGE, hear)
  },
  /** What was done in a Project, or with `null` to the Model groups: the newest entries, or those before one of them. */
  activity: (projectId: string | null, before?: number): Promise<ShownEntry[]> => ipcRenderer.invoke(CORE_ACTIVITY, projectId, before),
  /** The path of a file the user chose or dropped, to add it with an Action. Empty if it is not a file on this Mac. */
  pathOf: (file: File): string => {
    const path = webUtils.getPathForFile(file)
    if (path) ipcRenderer.send(FILES_CHOSEN, path)
    return path
  },
  /**
   * What generating on a Node takes now, for all its Results, also while something is still missing on it. Can take seconds,
   * because Higgsfield is asked. What was asked before is remembered for a while.
   */
  price: (nodeId: string): Promise<Price> => ipcRenderer.invoke(CORE_PRICE, nodeId),
  /** With which Models a Result can be upscaled or lose its background now, how large it would be and what it takes, or why it cannot be done. */
  offer: (asked: OfferAsked): Promise<Offer> => ipcRenderer.invoke(CORE_OFFER, asked),
  /**
   * Looks for the unclear Jobs of a Run among the newest ones on Higgsfield, which can take seconds. Rejects only if the data cannot
   * be read.
   */
  lookForJobs: (runId: string): Promise<FoundJobs> => ipcRenderer.invoke(CORE_LOOK_FOR_JOBS, runId),
  /** The Results of a Project whose files are not there, or not all of them. */
  missingFiles: (projectId: string): Promise<MissingFiles[]> => ipcRenderer.invoke(CORE_MISSING_FILES, projectId),
  /** Shows a file or a Project's folder in Finder. Returns why that was not possible, or `null`. */
  showInFinder: (what: FileToShow): Promise<string | null> => ipcRenderer.invoke(FILES_SHOW, what),
  /** Imports the 3D model into Blender. Answers once Blender is closed, with why the model was not in it, or `null`. */
  openInBlender: (resultId: string): Promise<string | null> => ipcRenderer.invoke(BLENDER_OPEN, resultId),
  /** What `keepPreview` was given for the file a Result has now. `null` if there is none, or no file. */
  readPreview: (resultId: string): Promise<Uint8Array<ArrayBuffer> | null> => ipcRenderer.invoke(PREVIEW_READ, resultId),
  /** Keeps something small that is made from the file of a Result to show it, until the file changes. */
  keepPreview: (resultId: string, content: Uint8Array): Promise<void> => ipcRenderer.invoke(PREVIEW_KEEP, resultId, content),
  /** Lets the user choose a Project file. Returns its path, or `null` if they did not. */
  chooseFile: (what: FileToChoose): Promise<string | null> => ipcRenderer.invoke(FILES_CHOOSE, what),
  /** The paths of the Project files the user opened in Finder since this was last asked. */
  takeOpenedFiles: (): Promise<string[]> => ipcRenderer.invoke(FILES_TAKE_OPENED),
  onOpenedFiles: (listener: () => void): void => { ipcRenderer.on(FILES_OPENED, listener) },
  /** Where one of the programs HiggsFlow starts is now. Can take seconds, because it may have to ask the user's shell. */
  findProgram: (id: ProgramId): Promise<ProgramPlace> => ipcRenderer.invoke(PROGRAMS_FIND, id),
  /** Makes `findProgram` ask the shell again. */
  lookAgainForPrograms: (): Promise<void> => ipcRenderer.invoke(PROGRAMS_LOOK_AGAIN),
  /** Lets the user show where a program is. Returns why that place was not taken, or `null`. */
  chooseProgram: (id: ProgramId): Promise<string | null> => ipcRenderer.invoke(PROGRAMS_CHOOSE, id),
  /** Lets HiggsFlow find a program by itself again. Returns why that did not work, or `null`. */
  forgetProgram: (id: ProgramId): Promise<string | null> => ipcRenderer.invoke(PROGRAMS_FORGET, id),
  /** A sentence for each program that is not where the user chose it any more. */
  gonePrograms: (): Promise<string[]> => ipcRenderer.invoke(PROGRAMS_GONE),
  /** How things stand with Higgsfield now. Can take seconds, because Higgsfield is asked. */
  higgsfieldState: (): Promise<HiggsfieldState> => ipcRenderer.invoke(HIGGSFIELD_STATE),
  /** Opens Higgsfield's page in the browser and answers when the user is done there: why it did not work, or `null`. */
  signIn: (): Promise<string | null> => ipcRenderer.invoke(HIGGSFIELD_SIGN_IN),
  /** `signIn` then answers with `null`. */
  stopSigningIn: (): Promise<void> => ipcRenderer.invoke(HIGGSFIELD_STOP_SIGNING_IN),
  /** Returns why that did not work, or `null`. */
  chooseWorkspace: (id: string): Promise<string | null> => ipcRenderer.invoke(HIGGSFIELD_CHOOSE_WORKSPACE, id),
  /** Hears when the user asks for it in the menu of the Mac. */
  onSetUpHiggsfield: (listener: () => void): void => { ipcRenderer.on(HIGGSFIELD_SET_UP, listener) },
  /** Whether the user was neither led through the first start yet nor skipped it. */
  isFirstStartDue: (): Promise<boolean> => ipcRenderer.invoke(FIRST_START_IS_DUE),
  endFirstStart: (): void => ipcRenderer.send(FIRST_START_END),
  /** Only for `noteError`, which makes such notes. */
  keepErrorNote: (note: ErrorNote): void => ipcRenderer.send(ERRORS_KEEP, note),
  /** Shows the file with the notes about errors in Finder. */
  showErrorNotes: (): Promise<void> => ipcRenderer.invoke(ERRORS_SHOW),
  /** The conversations of a Project, the one used last first. */
  conversations: (projectId: string): Promise<ListedConversation[]> => ipcRenderer.invoke(CHAT_CONVERSATIONS, projectId),
  /** What was said in a conversation, oldest first. */
  chatMessages: (conversationId: string): Promise<ChatMessage[]> => ipcRenderer.invoke(CHAT_MESSAGES, conversationId),
  /** With a new id for the conversation, the message begins one with this program. The Nodes go along. Returns why it was not sent, or `null`. */
  sendMessage: (to: { projectId: string; conversationId: string; program: ChatProgram }, text: string, nodes: SentNode[]): Promise<string | null> =>
    ipcRenderer.invoke(CHAT_SEND, to, text, nodes),
  /**
   * Sends the newest message once more, if it got no whole answer. `allow` lets the version of the program answer that HiggsFlow
   * does not know. Returns why it was not sent, or `null`.
   */
  sendAgain: (conversationId: string, allow = false): Promise<string | null> => ipcRenderer.invoke(CHAT_AGAIN, conversationId, allow),
  /** Answers when the Agent's program is gone. */
  stopAgent: (conversationId: string): Promise<void> => ipcRenderer.invoke(CHAT_STOP, conversationId),
  /** With which sign-in this program would answer now. Can take seconds, because the program is asked. */
  signInOf: (program: ChatProgram): Promise<SignIn> => ipcRenderer.invoke(CHAT_SIGN_IN, program),
  /** The ids of the messages of a conversation from which something came that can be undone. */
  undoableMessages: (conversationId: string): Promise<string[]> => ipcRenderer.invoke(CHAT_UNDOABLE, conversationId),
  /** Hears of each message that is new or different. Returns a function that stops listening. */
  onChatChange: (listener: (conversationId: string, message: ChatMessage) => void): (() => void) => {
    const hear = (_event: unknown, conversationId: string, message: ChatMessage) => listener(conversationId, message)
    ipcRenderer.on(CHAT_CHANGE, hear)
    return () => ipcRenderer.removeListener(CHAT_CHANGE, hear)
  },
  /** Opens a page in the user's browser. Any other address is left alone. */
  openLink: (address: string): void => ipcRenderer.send(LINK_OPEN, address),
  /** Remembers which Project to open at the next start. */
  useProject: (id: string): void => ipcRenderer.send(CORE_USE_PROJECT, id),
  /** Reads the Models from Higgsfield again. False if it did not answer. */
  refreshModels: (): Promise<boolean> => ipcRenderer.invoke(CORE_REFRESH_MODELS),
  /** Reads the voices from Higgsfield again. False if it did not answer. */
  refreshVoices: (): Promise<boolean> => ipcRenderer.invoke(CORE_REFRESH_VOICES),
  /** Hands over what the prototype left in this window's storage. Gives a sentence for the user if that did not work, else `null`. */
  importPrototype: (stored: string): Promise<string | null> => ipcRenderer.invoke(CORE_IMPORT_PROTOTYPE, stored),
  /** Draws pictures when the core needs some that only the window can make. */
  onDraw: (draw: (wanted: PicturesToDraw) => Promise<DrawnPictures>): void => {
    ipcRenderer.on(PICTURES_DRAW, ({ ports: [port] }, wanted: PicturesToDraw) => {
      // Closing it says that there is no answer. The error itself is noted in the window.
      draw(wanted).then((drawn) => port!.postMessage(drawn), () => port!.close())
    })
  },
  /** Which Agents are connected, and whether they can reach the app. */
  agentAccess: (): Promise<AgentAccess> => ipcRenderer.invoke(AGENTS_ACCESS),
  connectAgent: (name: string): Promise<ConnectAnswer> => ipcRenderer.invoke(AGENTS_CONNECT, name),
  removeAgent: (id: string): Promise<AgentsAnswer> => ipcRenderer.invoke(AGENTS_REMOVE, id),
  /** Answers when nothing of what this Agent asked for is being saved any more. It stays stopped, also after a restart. */
  stopConnectedAgent: (name: string): Promise<AgentsAnswer> => ipcRenderer.invoke(AGENTS_STOP, name),
  letAgentContinue: (name: string): Promise<AgentsAnswer> => ipcRenderer.invoke(AGENTS_LET_CONTINUE, name),
  /** Hears the name of an Agent whenever it uses the app. Returns a function that stops listening. */
  onAgentAtWork: (listener: (name: string) => void): (() => void) => {
    const hear = (_event: unknown, name: string) => listener(name)
    ipcRenderer.on(AGENTS_AT_WORK, hear)
    return () => ipcRenderer.removeListener(AGENTS_AT_WORK, hear)
  },
  /** Tries again to let Agents in at the port that was taken. */
  listenForAgents: (): Promise<AgentsAnswer> => ipcRenderer.invoke(AGENTS_LISTEN),
  useAnotherPort: (): Promise<AgentsAnswer> => ipcRenderer.invoke(AGENTS_USE_ANOTHER_PORT),
  /** Hears of all that Agents ask the user for: how it stands now, and each time it is different. Returns a function that stops listening. */
  onApprovals: (listener: (approvals: Approval[]) => void): (() => void) => {
    const hear = (_event: unknown, approvals: Approval[]) => listener(approvals)
    ipcRenderer.on(APPROVALS_CHANGE, hear)
    ipcRenderer.send(APPROVALS_FOLLOW)
    return () => ipcRenderer.removeListener(APPROVALS_CHANGE, hear)
  },
  /** Has it done. Answers when that is finished, or the user is asked anew. */
  approve: (id: string): Promise<Answered> => ipcRenderer.invoke(APPROVALS_APPROVE, id),
  decline: (id: string, why: string): Promise<Answered> => ipcRenderer.invoke(APPROVALS_DECLINE, id, why),
  /** Hears the id of an Approval whose notification the user clicked. Returns a function that stops listening. */
  onShowApproval: (listener: (id: string) => void): (() => void) => {
    const hear = (_event: unknown, id: string) => listener(id)
    ipcRenderer.on(APPROVALS_SHOW, hear)
    return () => ipcRenderer.removeListener(APPROVALS_SHOW, hear)
  },
  copyText: (text: string): Promise<void> => ipcRenderer.invoke(TEXT_COPY, text),
  /** Which version runs, and what is known about newer ones. */
  updates: (): Promise<UpdateState> => ipcRenderer.invoke(UPDATES_STATE),
  onUpdates: (listener: (state: UpdateState) => void): void => { ipcRenderer.on(UPDATES_CHANGE, (_event, state: UpdateState) => listener(state)) },
  /** The user wants to see that, from the menu of the Mac. */
  onShowUpdates: (listener: () => void): void => { ipcRenderer.on(UPDATES_SHOW, listener) },
  /** Looks for a newer version now. What comes of it, here and with the others, is told to `onUpdates`. */
  lookForUpdate: (): Promise<void> => ipcRenderer.invoke(UPDATES_LOOK),
  lookForUpdatesByItself: (on: boolean): Promise<void> => ipcRenderer.invoke(UPDATES_LOOK_BY_ITSELF, on),
  /** Downloads the newer version, which is installed when the app ends. */
  installUpdate: (): Promise<void> => ipcRenderer.invoke(UPDATES_INSTALL),
  /** Ends the app as soon as nothing would be broken off, and starts the new version. */
  restartToUpdate: (): Promise<void> => ipcRenderer.invoke(UPDATES_RESTART),
  /** Gives up the download, or the wait for the restart. */
  stopUpdate: (): Promise<void> => ipcRenderer.invoke(UPDATES_STOP),
  /** The window closes only when what `save` returns is done. */
  onClosing: (save: () => Promise<unknown>): void => {
    ipcRenderer.on(WINDOW_CLOSING, () => void save().catch(() => {}).then(() => ipcRenderer.send(WINDOW_READY_TO_CLOSE)))
  },
}

export type HiggsflowApi = typeof api

contextBridge.exposeInMainWorld('higgsflow', api)
