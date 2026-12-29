import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { AskedAction } from '../core/actions'
import type { AgentAccess } from '../shared/agents'
import type { Answered, Approval } from '../shared/approvals'
import type { Change, MissingFiles, Outcome, Part, PartAnswer, PartOutcome, ShownEntry, Snapshot } from '../shared/changes'
import type { ChatMessage, ChatProgram, ListedConversation, SentNode, SignIn } from '../shared/chat'
import type { Price } from '../shared/credits'
import * as channels from '../shared/connection'
import type {
  AgentsAnswer, ConnectAnswer, DataProblem, DrawnPictures, FileToChoose, FileToShow, KeptPreview, PicturesToDraw, SnapshotAnswer,
} from '../shared/connection'
import type { ErrorNote } from '../shared/errorNotes'
import type { FoundJobs } from '../shared/foundJobs'
import type { HiggsfieldState } from '../shared/higgsfield'
import type { ProgramId, ProgramPlace } from '../shared/programs'
import type { Offer, OfferAsked } from '../shared/resultRuns'
import type { UpdateState } from '../shared/updates'

/** Hears what the main process says there. Returns a function that stops listening, like every `on…` below. */
function listen<Said extends unknown[]>(channel: string, listener: (...said: Said) => void): () => void {
  const hear = (_event: unknown, ...said: unknown[]) => listener(...said as Said)
  ipcRenderer.on(channel, hear)
  return () => ipcRenderer.removeListener(channel, hear)
}

const api = {
  /** Answers when it is clear whether the data opens. `null` if it does. */
  dataProblem: (): Promise<DataProblem | null> => ipcRenderer.invoke(channels.DATA_PROBLEM),
  /** Restores the backup named in the problem and opens the data. Answers like `dataProblem`. */
  restoreBackup: (): Promise<DataProblem | null> => ipcRenderer.invoke(channels.DATA_RESTORE),
  quit: (): Promise<void> => ipcRenderer.invoke(channels.APP_QUIT),
  /** Does several Actions as one. */
  run: (asked: AskedAction[]): Promise<Outcome> => ipcRenderer.invoke(channels.CORE_RUN, asked),
  /** `seen` is the id of the step that was named to the user. */
  undo: (projectId: string | null, seen: number): Promise<Outcome> => ipcRenderer.invoke(channels.CORE_UNDO, projectId, seen),
  redo: (projectId: string | null): Promise<Outcome> => ipcRenderer.invoke(channels.CORE_REDO, projectId),
  /** What undoing a part would do now. Changes nothing. */
  partToUndo: (part: Part): Promise<PartAnswer> => ipcRenderer.invoke(channels.CORE_PART_TO_UNDO, part),
  /** Undoes it, if that is still what the user has `seen`. */
  undoPart: (part: Part, seen: string): Promise<PartOutcome> => ipcRenderer.invoke(channels.CORE_UNDO_PART, part, seen),
  snapshot: async (): Promise<Snapshot> => {
    const answer: SnapshotAnswer = await ipcRenderer.invoke(channels.CORE_SNAPSHOT)
    if (!answer.ok) throw new Error(answer.reason)
    return answer.snapshot
  },
  onChange: (listener: (change: Change) => void): (() => void) => listen(channels.CORE_CHANGE, listener),
  /** What was done in a Project, or with `null` to the Model groups: the newest entries, or those before one of them. */
  activity: (projectId: string | null, before?: number): Promise<ShownEntry[]> => ipcRenderer.invoke(channels.CORE_ACTIVITY, projectId, before),
  /** The path of a file the user chose or dropped, to add it with an Action. Empty if it is not a file on this Mac. */
  pathOf: (file: File): string => {
    const path = webUtils.getPathForFile(file)
    if (path) ipcRenderer.send(channels.FILES_CHOSEN, path)
    return path
  },
  /**
   * What generating on a Node takes now, for all its Results, also while something is still missing on it. Can take seconds,
   * because Higgsfield is asked. What was asked before is remembered for a while.
   */
  price: (nodeId: string): Promise<Price> => ipcRenderer.invoke(channels.CORE_PRICE, nodeId),
  /** With which Models a Result can be upscaled or lose its background now, how large it would be and what it takes, or why it cannot be done. */
  offer: (asked: OfferAsked): Promise<Offer> => ipcRenderer.invoke(channels.CORE_OFFER, asked),
  /**
   * Looks for the unclear Jobs of a Run among the newest ones on Higgsfield, which can take seconds. Rejects only if the data cannot
   * be read.
   */
  lookForJobs: (runId: string): Promise<FoundJobs> => ipcRenderer.invoke(channels.CORE_LOOK_FOR_JOBS, runId),
  /** The Results of a Project whose files are not there, or not all of them. */
  missingFiles: (projectId: string): Promise<MissingFiles[]> => ipcRenderer.invoke(channels.CORE_MISSING_FILES, projectId),
  /** Shows a file or a Project's folder in Finder. Returns why that was not possible, or `null`. */
  showInFinder: (what: FileToShow): Promise<string | null> => ipcRenderer.invoke(channels.FILES_SHOW, what),
  /** Imports the 3D model into Blender. Answers once Blender is closed, with why the model was not in it, or `null`. */
  openInBlender: (resultId: string): Promise<string | null> => ipcRenderer.invoke(channels.BLENDER_OPEN, resultId),
  /** Whether something is kept that `keepPreview` was given for the file a Result has now. `null` if there is no file. */
  lookForPreview: (resultId: string): Promise<KeptPreview | null> => ipcRenderer.invoke(channels.PREVIEW_LOOK, resultId),
  /** Keeps something small that is made from the file of a Result to show it, until the file changes. False if that was not possible. */
  keepPreview: (resultId: string, content: Uint8Array): Promise<boolean> => ipcRenderer.invoke(channels.PREVIEW_KEEP, resultId, content),
  /** Lets the user choose a Project file. Returns its path, or `null` if they did not. */
  chooseFile: (what: FileToChoose): Promise<string | null> => ipcRenderer.invoke(channels.FILES_CHOOSE, what),
  /** The paths of the Project files the user opened in Finder since this was last asked. */
  takeOpenedFiles: (): Promise<string[]> => ipcRenderer.invoke(channels.FILES_TAKE_OPENED),
  onOpenedFiles: (listener: () => void): (() => void) => listen(channels.FILES_OPENED, listener),
  /** Where one of the programs HiggsFlow starts is now. Can take seconds, because it may have to ask the user's shell. */
  findProgram: (id: ProgramId): Promise<ProgramPlace> => ipcRenderer.invoke(channels.PROGRAMS_FIND, id),
  /** Makes `findProgram` ask the shell again. */
  lookAgainForPrograms: (): Promise<void> => ipcRenderer.invoke(channels.PROGRAMS_LOOK_AGAIN),
  /** Lets the user show where a program is. Returns why that place was not taken, or `null`. */
  chooseProgram: (id: ProgramId): Promise<string | null> => ipcRenderer.invoke(channels.PROGRAMS_CHOOSE, id),
  /** Lets HiggsFlow find a program by itself again. Returns why that did not work, or `null`. */
  forgetProgram: (id: ProgramId): Promise<string | null> => ipcRenderer.invoke(channels.PROGRAMS_FORGET, id),
  /** A sentence for each program that is not where the user chose it any more. */
  gonePrograms: (): Promise<string[]> => ipcRenderer.invoke(channels.PROGRAMS_GONE),
  /** How things stand with Higgsfield now. Can take seconds, because Higgsfield is asked. */
  higgsfieldState: (): Promise<HiggsfieldState> => ipcRenderer.invoke(channels.HIGGSFIELD_STATE),
  /** Opens Higgsfield's page in the browser and answers when the user is done there: why it did not work, or `null`. */
  signIn: (): Promise<string | null> => ipcRenderer.invoke(channels.HIGGSFIELD_SIGN_IN),
  /** `signIn` then answers with `null`. */
  stopSigningIn: (): Promise<void> => ipcRenderer.invoke(channels.HIGGSFIELD_STOP_SIGNING_IN),
  /** Returns why that did not work, or `null`. */
  chooseWorkspace: (id: string): Promise<string | null> => ipcRenderer.invoke(channels.HIGGSFIELD_CHOOSE_WORKSPACE, id),
  /** Hears when the user asks for it in the menu of the Mac. */
  onSetUpHiggsfield: (listener: () => void): (() => void) => listen(channels.HIGGSFIELD_SET_UP, listener),
  /** Whether the user was neither led through the first start yet nor skipped it. */
  isFirstStartDue: (): Promise<boolean> => ipcRenderer.invoke(channels.FIRST_START_IS_DUE),
  endFirstStart: (): void => ipcRenderer.send(channels.FIRST_START_END),
  /** Only for `noteError`, which makes such notes. */
  keepErrorNote: (note: ErrorNote): void => ipcRenderer.send(channels.ERRORS_KEEP, note),
  /** Shows the file with the notes about errors in Finder. */
  showErrorNotes: (): Promise<void> => ipcRenderer.invoke(channels.ERRORS_SHOW),
  /** The conversations of a Project, the one used last first. */
  conversations: (projectId: string): Promise<ListedConversation[]> => ipcRenderer.invoke(channels.CHAT_CONVERSATIONS, projectId),
  /** What was said in a conversation, oldest first. */
  chatMessages: (conversationId: string): Promise<ChatMessage[]> => ipcRenderer.invoke(channels.CHAT_MESSAGES, conversationId),
  /** With a new id for the conversation, the message begins one with this program. The Nodes go along. Returns why it was not sent, or `null`. */
  sendMessage: (to: { projectId: string; conversationId: string; program: ChatProgram }, text: string, nodes: SentNode[]): Promise<string | null> =>
    ipcRenderer.invoke(channels.CHAT_SEND, to, text, nodes),
  /**
   * Sends the newest message once more, if it got no whole answer. `allow` lets the version of the program answer that HiggsFlow
   * does not know. Returns why it was not sent, or `null`.
   */
  sendAgain: (conversationId: string, allow = false): Promise<string | null> => ipcRenderer.invoke(channels.CHAT_AGAIN, conversationId, allow),
  /** Answers when the Agent's program is gone. */
  stopAgent: (conversationId: string): Promise<void> => ipcRenderer.invoke(channels.CHAT_STOP, conversationId),
  /** With which sign-in this program would answer now. Can take seconds, because the program is asked. */
  signInOf: (program: ChatProgram): Promise<SignIn> => ipcRenderer.invoke(channels.CHAT_SIGN_IN, program),
  /** The ids of the messages of a conversation from which something came that can be undone. */
  undoableMessages: (conversationId: string): Promise<string[]> => ipcRenderer.invoke(channels.CHAT_UNDOABLE, conversationId),
  /** Hears of each message that is new or different. */
  onChatChange: (listener: (conversationId: string, message: ChatMessage) => void): (() => void) => listen(channels.CHAT_CHANGE, listener),
  /** Opens a page in the user's browser. Any other address is left alone. */
  openLink: (address: string): void => ipcRenderer.send(channels.LINK_OPEN, address),
  /** Remembers which Project to open at the next start. */
  useProject: (id: string): void => ipcRenderer.send(channels.CORE_USE_PROJECT, id),
  /** Reads the Models from Higgsfield again. False if it did not answer. */
  refreshModels: (): Promise<boolean> => ipcRenderer.invoke(channels.CORE_REFRESH_MODELS),
  /** Reads the voices from Higgsfield again. False if it did not answer. */
  refreshVoices: (): Promise<boolean> => ipcRenderer.invoke(channels.CORE_REFRESH_VOICES),
  /** Hands over what the prototype left in this window's storage. Gives a sentence for the user if that did not work, else `null`. */
  importPrototype: (stored: string): Promise<string | null> => ipcRenderer.invoke(channels.CORE_IMPORT_PROTOTYPE, stored),
  /** Draws pictures when the core needs some that only the window can make. */
  onDraw: (draw: (wanted: PicturesToDraw) => Promise<DrawnPictures>): void => {
    ipcRenderer.on(channels.PICTURES_DRAW, ({ ports: [port] }, wanted: PicturesToDraw) => {
      // Closing it says that there is no answer. The error itself is noted in the window.
      draw(wanted).then((drawn) => port!.postMessage(drawn), () => port!.close())
    })
  },
  /** Which Agents are connected, and whether they can reach the app. */
  agentAccess: (): Promise<AgentAccess> => ipcRenderer.invoke(channels.AGENTS_ACCESS),
  connectAgent: (name: string): Promise<ConnectAnswer> => ipcRenderer.invoke(channels.AGENTS_CONNECT, name),
  removeAgent: (id: string): Promise<AgentsAnswer> => ipcRenderer.invoke(channels.AGENTS_REMOVE, id),
  /** Answers when nothing of what this Agent asked for is being saved any more. It stays stopped, also after a restart. */
  stopConnectedAgent: (name: string): Promise<AgentsAnswer> => ipcRenderer.invoke(channels.AGENTS_STOP, name),
  letAgentContinue: (name: string): Promise<AgentsAnswer> => ipcRenderer.invoke(channels.AGENTS_LET_CONTINUE, name),
  /** Hears the name of an Agent whenever it uses the app. */
  onAgentAtWork: (listener: (name: string) => void): (() => void) => listen(channels.AGENTS_AT_WORK, listener),
  /** Tries again to let Agents in at the port that was taken. */
  listenForAgents: (): Promise<AgentsAnswer> => ipcRenderer.invoke(channels.AGENTS_LISTEN),
  useAnotherPort: (): Promise<AgentsAnswer> => ipcRenderer.invoke(channels.AGENTS_USE_ANOTHER_PORT),
  /** Hears of all that Agents ask the user for: how it stands now, and each time it is different. */
  onApprovals: (listener: (approvals: Approval[]) => void): (() => void) => {
    const stop = listen(channels.APPROVALS_CHANGE, listener)
    ipcRenderer.send(channels.APPROVALS_FOLLOW)
    return stop
  },
  /** Has it done. Answers when that is finished, or the user is asked anew. */
  approve: (id: string): Promise<Answered> => ipcRenderer.invoke(channels.APPROVALS_APPROVE, id),
  decline: (id: string, why: string): Promise<Answered> => ipcRenderer.invoke(channels.APPROVALS_DECLINE, id, why),
  /** Hears the id of an Approval whose notification the user clicked. */
  onShowApproval: (listener: (id: string) => void): (() => void) => listen(channels.APPROVALS_SHOW, listener),
  copyText: (text: string): Promise<void> => ipcRenderer.invoke(channels.TEXT_COPY, text),
  /** Which version runs, and what is known about newer ones. */
  updates: (): Promise<UpdateState> => ipcRenderer.invoke(channels.UPDATES_STATE),
  onUpdates: (listener: (state: UpdateState) => void): (() => void) => listen(channels.UPDATES_CHANGE, listener),
  /** The user wants to see that, from the menu of the Mac. */
  onShowUpdates: (listener: () => void): (() => void) => listen(channels.UPDATES_SHOW, listener),
  /** Looks for a newer version now. What comes of it, here and with the others, is told to `onUpdates`. */
  lookForUpdate: (): Promise<void> => ipcRenderer.invoke(channels.UPDATES_LOOK),
  lookForUpdatesByItself: (on: boolean): Promise<void> => ipcRenderer.invoke(channels.UPDATES_LOOK_BY_ITSELF, on),
  /** Downloads the newer version, which is installed when the app ends. */
  installUpdate: (): Promise<void> => ipcRenderer.invoke(channels.UPDATES_INSTALL),
  /** Ends the app as soon as nothing would be broken off, and starts the new version. */
  restartToUpdate: (): Promise<void> => ipcRenderer.invoke(channels.UPDATES_RESTART),
  /** Gives up the download, or the wait for the restart. */
  stopUpdate: (): Promise<void> => ipcRenderer.invoke(channels.UPDATES_STOP),
  /** The window closes only when what `save` returns is done. */
  onClosing: (save: () => Promise<unknown>): void => {
    ipcRenderer.on(channels.WINDOW_CLOSING, () => void save().catch(() => {}).then(() => ipcRenderer.send(channels.WINDOW_READY_TO_CLOSE)))
  },
}

export type HiggsflowApi = typeof api

contextBridge.exposeInMainWorld('higgsflow', api)
