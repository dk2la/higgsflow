import { PROGRAM_NAMES } from './programs'

/** The programs that can answer in the chat, the one that is used first unless the user chooses. */
export const CHAT_PROGRAMS = ['claude', 'codex'] as const
export type ChatProgram = (typeof CHAT_PROGRAMS)[number]

/** The sign-in with which a program answers. The user made it in the program itself, and HiggsFlow knows only what the program says of it. */
export interface SignIn {
  /** `plan` when its answers count towards the plan of the user, and `use` when somebody charges for each. */
  paidBy: 'plan' | 'use' | 'unknown'
  /** The company in whose cloud it is answered, and which charges for that, if it is not the one that made the program. */
  through?: string
}

/** What the Agent in the chat is called on the Board and in the Activity, apart from the same program in a terminal. */
export const nameInChat = (program: ChatProgram): string => `${PROGRAM_NAMES[program]} (chat)`

/** What an Agent said and did, in the order it came. The text is Markdown. A program wrote it, so nothing in it is trusted. */
export type AnswerPart =
  | { kind: 'text'; text: string }
  | {
    kind: 'action'; id: string; name: string; input: unknown
    /**
     * `asked` when nothing was done yet, because the user has to approve it. `cut off` when the answer ended first, so that only the
     * Board shows whether it was done.
     */
    state: 'running' | 'done' | 'failed' | 'asked' | 'cut off'
    /** What it did, in the words of undo, such as "rename Anna". */
    did?: string
    /** The ids of what it made or changed, as far as its input does not have them. */
    made?: string[]
    /** It generated without asking the user, because the Budget allows it. */
    withinBudget?: true
  }

/** A Node the user sent along with a message. The name is the one it had then. */
export interface SentNode { id: string; name: string }

/** One message of the user, with the answer to it. */
export interface ChatMessage {
  id: string
  text: string
  /** The Nodes that were selected when it was sent. */
  nodes: SentNode[]
  /** When it was sent, or sent again. */
  sentAt: number
  answer: AnswerPart[]
  /** `interrupted` when the app was closed before the answer was complete. */
  state: 'working' | 'done' | 'stopped' | 'interrupted' | 'failed'
  /** Why it failed and what the user can do. */
  problem: string | null
  /** When the limit of the user's plan ends, if that is why it failed and the time is known. */
  until: number | null
  /** What the user should know about the program that answers. */
  notes: string[]
  /** The version of the program, if it was not started because HiggsFlow does not know what that one can do. The user may allow it. */
  unknownVersion?: string | undefined
  /** Whether the program did not know what was said before this message, so that its answer does not build on that. */
  startsAnew: boolean
}

/** What the user and an Agent say to each other, from a first message on. It belongs to a Project. */
export interface Conversation {
  id: string
  projectId: string
  /** The one that answers, from the first message on. No other one knows what was said. */
  program: ChatProgram
  /** The program's own name for it, once something was said in it that is worth going on from. */
  session: string | null
}

/** What the user finds a conversation by. */
export interface ListedConversation extends Pick<ChatMessage, 'sentAt' | 'state'>, Pick<Conversation, 'id' | 'program'> {
  /** How its first message begins. The other fields are those of its last one. */
  title: string
}

/** Ends an answer. Nobody knows what became of an Action that was not over by then. */
export function endAnswer(
  message: ChatMessage, { state, problem = null, until = null, unknownVersion }: Pick<ChatMessage, 'state'> & Partial<Pick<ChatMessage, 'problem' | 'until' | 'unknownVersion'>>,
): void {
  for (const part of message.answer) if (part.kind === 'action' && part.state === 'running') part.state = 'cut off'
  Object.assign(message, { state, problem, until, unknownVersion })
}
