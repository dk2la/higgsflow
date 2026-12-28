import type { AgentServer } from '../agents'
import { listed, named } from '../agents/size'
import type { Core } from '../core'
import type { Actor } from '../shared/changes'
import { endAnswer, type AnswerPart, type ChatMessage, type Conversation, type ListedConversation, type SentNode } from '../shared/chat'
import { outcomeOf } from '../shared/chatActions'
import { noteError } from '../shared/errorNotes'
import { PROGRAM_NAMES } from '../shared/programs'
import { ask, failed, type AgentEvent, type Ending, type Limits, type Running } from './chatRunner'
import { claudeCode } from './claudeCode'
import type { Programs } from './programs'

/** What the user and an Agent say to each other. A Project has any number of conversations, and each may go on while another does. */
export interface Chat {
  /** Those of a Project, the one used last first. */
  conversations(projectId: string): Promise<ListedConversation[]>
  /** Oldest first. None in a conversation that has not begun. */
  messages(conversationId: string): Promise<ChatMessage[]>
  /**
   * Hands a message to the Agent, once it is saved, with the Nodes the user has selected. The first one begins the conversation.
   * Gives why it was not sent, else `null`.
   */
  send(to: { projectId: string; conversationId: string }, text: string, nodes?: SentNode[]): Promise<string | null>
  /** Hands over the newest message once more, if it got no whole answer. Its answer begins anew. Otherwise like `send`. */
  again(conversationId: string): Promise<string | null>
  /** Ends the Agent's program and then declines what it asked the user for. Done when the program is gone. */
  stop(conversationId: string): Promise<void>
  /** Ends all that is running, and is done when that is saved. Nothing of it continues later. */
  close(): Promise<void>
}

/** One in which something was sent since the app was opened. */
interface Open extends Conversation {
  messages: ChatMessage[]
  running: Running | null
  /** Until a message was handed over and answered. */
  work: Promise<void> | null
  /** Set while the user is stopping it, until it can do the next message. */
  stopping?: boolean
  /** Set when its Project was deleted. */
  gone?: true
}

export interface ChatOptions {
  programs: Pick<Programs, 'toStart'>
  /** Where the programs work. Nothing is ever put there. A file with the same name beside it may hold settings for them. */
  folder: string
  /** Where conversations are kept, and what the Agent works on. */
  opened: Promise<Pick<Core, 'conversations' | 'onChange' | 'snapshot' | 'approvals' | 'decline'>>
  /** Lets the Agent in. */
  agents: Promise<Pick<AgentServer, 'letIn' | 'state'>>
  /** Told a message when it is new or different, a moment later: a program writes dozens of words in a millisecond. */
  show?(conversationId: string, message: ChatMessage): void
  limits?: Limits
}
const MOMENT_MS = 40
/** How much of an answer a crash may take. */
const SAVE_MS = 1000

const notAnswered = () => ({ sentAt: Date.now(), answer: [], state: 'working', problem: null, until: null, notes: [] }) satisfies Partial<ChatMessage>

function addTo(answer: AnswerPart[], event: AgentEvent): void {
  if (event.type === 'text') {
    const last = answer.at(-1)
    if (last?.kind === 'text') last.text += event.text
    else answer.push({ kind: 'text', text: event.text })
  } else if (event.type === 'action begun') {
    answer.push({ kind: 'action', id: event.id, name: event.name, input: event.input, state: 'running' })
  } else if (event.type === 'action ended') {
    for (const part of answer) if (part.kind === 'action' && part.id === event.id) Object.assign(part, outcomeOf(part.name, event.answer, event.failed))
  }
}

/** Does something with a message a little later, and only once however often it is asked meanwhile. */
function later(ms: number, work: (conversation: Open, message: ChatMessage) => void) {
  const waiting = new Set<ChatMessage>()
  return (conversation: Open, message: ChatMessage): void => {
    if (waiting.has(message)) return
    waiting.add(message)
    setTimeout(() => {
      waiting.delete(message)
      if (!conversation.gone) work(conversation, message)
    }, ms)
  }
}

const USER: Actor = { kind: 'user' }
/** So that the Activity tells it apart from the same program in a terminal. */
const NAME_IN_CHAT = `${PROGRAM_NAMES[claudeCode.id]} (chat)`
/** Many can be selected at once. The Agent reads the rest from the Board. */
const MOST_BYTES_OF_NODES = 8000

/**
 * What the app says at the beginning of a message, in one line. The names in it may be from anybody, so they cannot end the line or the
 * element, nor name a file to a program that would send it along: `@/etc/hosts` does that in Claude Code. A message that begins with it
 * is no command of the program either, whatever the user wrote.
 */
const asData = (data: object): string =>
  `<higgsflow>${JSON.stringify(data).replace(/[<@]/g, (sign) => `\\u00${sign.charCodeAt(0).toString(16)}`)}</higgsflow>`

export function openChat({ programs, folder, opened, agents, show, limits }: ChatOptions): Chat {
  const conversations = new Map<string, Open>()
  let closed = false

  void opened.then((core) => core.onChange(({ written }) => {
    for (const { table, id, row } of written) if (table === 'projects' && !row) forget(id)
  }))

  /** The core has removed them already. */
  function forget(projectId: string): void {
    for (const conversation of conversations.values()) {
      if (conversation.projectId !== projectId) continue
      conversation.gone = true
      void conversation.running?.stop()
      // Until then quitting has to wait for it.
      void Promise.resolve(conversation.work).then(() => conversations.delete(conversation.id))
    }
  }

  const keep = async (conversation: Open, message: ChatMessage) => (await opened).conversations.keep(conversation, message)
  const showLater = later(MOMENT_MS, ({ id }, message) => show?.(id, message))
  const saveLater = later(SAVE_MS, (conversation, message) => {
    // The end of an answer is saved at once.
    if (message.state === 'working') void keep(conversation, message)
  })
  function changed(conversation: Open, message: ChatMessage): void {
    showLater(conversation, message)
    saveLater(conversation, message)
  }

  async function open(id: string, projectId?: string): Promise<Open | undefined> {
    const kept = conversations.get(id) ?? await (await opened).conversations.read(id)
    const begun = conversations.get(id)
    if (begun) return begun
    if (!kept && projectId === undefined) return undefined
    const conversation: Open = { ...(kept ?? { id, projectId: projectId!, program: claudeCode.id, session: null, messages: [] }), running: null, work: null }
    conversations.set(id, conversation)
    return conversation
  }

  /** Saves the message, new or anew, and has it answered. */
  async function handOver(conversation: Open, message: ChatMessage): Promise<string | null> {
    if (closed) return 'HiggsFlow is closing.'
    if (conversation.work) return 'The Agent is still working on your last message.'
    const kept = keep(conversation, message)
    conversation.work = kept.then((reason) => (reason ? undefined : answer(conversation, message))).finally(() => { conversation.work = null })
    const reason = await kept
    return reason && `Your message was not sent. ${reason}`
  }

  async function answer(conversation: Open, message: ChatMessage): Promise<void> {
    conversation.messages = [...conversation.messages.filter(({ id }) => id !== message.id), message]
    const askAll = async () => {
      let ending = await askOnce(conversation, message)
      // Without a session there is none to forget.
      while (ending.state === 'forgotten') {
        conversation.session = null
        message.startsAnew = true
        ending = await askOnce(conversation, message)
      }
      return ending
    }
    const ending = await askAll().catch((error: unknown) => {
      noteError('A message was not handed to the Agent', error)
      return failed('HiggsFlow could not hand your message to the Agent. Restart HiggsFlow, then send it again.')
    })
    const isInterrupted = ending.state === 'stopped' && closed
    endAnswer(message, isInterrupted ? { state: 'interrupted' } : ending)
    changed(conversation, message)
    // The next message need not wait for this: the core does one after the other, also when the app quits.
    void keep(conversation, message).then((reason) => {
      if (!reason || conversation.gone) return
      message.notes = [...message.notes, `This answer is not saved, so it will be gone when you close HiggsFlow. ${reason}`]
      changed(conversation, message)
    })
  }

  /** The message with what the Agent has to know about the Board: which Project is open, and what "this one" is. */
  async function forAgent({ projectId }: Open, { text, nodes }: ChatMessage): Promise<string> {
    const { rows } = await (await opened).snapshot()
    const project = rows.projects.find(({ id }) => id === projectId)
    const onBoard = new Map(rows.nodes.map((node) => [node.id, node]))
    return `${asData({
      ...(project && { project: named(project) }),
      ...listed('selectedNodes', nodes, MOST_BYTES_OF_NODES, (node) => {
        const now = onBoard.get(node.id)
        return now ? { ...named(now), kind: now.kind } : { ...named(node), deleted: true }
      }),
    })}\n\n${text}`
  }

  /** Whether nothing may be started for this conversation. */
  const isOff = ({ gone, stopping }: Open) => closed || gone || stopping

  /** What the Agent asked for in this conversation and the user has not decided yet. */
  async function declineAsked({ messages }: Open): Promise<void> {
    const core = await opened
    for (const { id, message, state } of core.approvals()) {
      if (state === 'waiting' && messages.some((each) => each.id === message)) core.decline(USER, id, 'The user stopped you before they had answered.')
    }
  }

  /** Starts the program for this message, and lets it in for as long as it runs. */
  async function askOnce(conversation: Open, message: ChatMessage): Promise<Ending> {
    const [server, text] = await Promise.all([agents, forAgent(conversation, message)])
    if (isOff(conversation)) return { state: 'stopped' }
    const { problem } = server.state()
    if (problem) return failed(`The Agent cannot reach the board. ${problem} You can do that under “Connect an agent”. Then send your message again.`)
    const access = server.letIn(NAME_IN_CHAT, message.id)
    let { session } = conversation
    conversation.running = ask(claudeCode, programs, folder, { text, session, access }, (event) => {
      if (event.type === 'started') ({ session, notes: message.notes } = event)
      else {
        // Not earlier, because the program may not have kept a conversation in which nothing was said.
        conversation.session = session
        addTo(message.answer, event)
      }
      changed(conversation, message)
    }, limits)
    changed(conversation, message)
    const ending = await conversation.running.over
    conversation.running = null
    // The process is gone. What it asked for just before may still be under way, for example until the price is known.
    const isOver = access.end()
    if (ending.state === 'stopped') {
      await declineAsked(conversation)
      void isOver.then(() => declineAsked(conversation))
    }
    return ending
  }

  return {
    conversations: async (projectId) => (await opened).conversations.list(projectId),
    messages: async (id) => (conversations.get(id) ?? await (await opened).conversations.read(id))?.messages ?? [],
    async send({ projectId, conversationId }, text, nodes = []) {
      const conversation = await open(conversationId, projectId)
      return handOver(conversation!, { id: crypto.randomUUID(), text, nodes, startsAnew: false, ...notAnswered() })
    },
    async again(id) {
      const conversation = await open(id)
      const last = conversation?.messages.at(-1)
      if (last?.state !== 'failed' && last?.state !== 'interrupted') return 'There is nothing to send again.'
      return handOver(conversation!, { ...last, ...notAnswered() })
    },
    async stop(id) {
      const conversation = conversations.get(id)
      if (!conversation?.work) return
      // The program may not have been started yet.
      conversation.stopping = true
      await conversation.running?.stop()
      await conversation.work
      conversation.stopping = false
    },
    async close() {
      closed = true
      await Promise.all([...conversations.values()].map(({ running, work }) => { void running?.stop(); return work }))
    },
  }
}
