import type { Core } from '../core'
import { endAnswer, type AnswerPart, type ChatMessage, type Conversation, type ListedConversation } from '../shared/chat'
import { ask, type AgentEvent, type Limits, type Running } from './chatRunner'
import { claudeCode } from './claudeCode'
import type { Programs } from './programs'

/** What the user and an Agent say to each other. A Project has any number of conversations, and each may go on while another does. */
export interface Chat {
  /** Those of a Project, the one used last first. */
  conversations(projectId: string): Promise<ListedConversation[]>
  /** Oldest first. None in a conversation that has not begun. */
  messages(conversationId: string): Promise<ChatMessage[]>
  /** Hands a message to the Agent, once it is saved. The first one begins the conversation. Gives why it was not sent, else `null`. */
  send(to: { projectId: string; conversationId: string }, text: string): Promise<string | null>
  /** Hands over the newest message once more, if it got no whole answer. Its answer begins anew. Otherwise like `send`. */
  again(conversationId: string): Promise<string | null>
  /** Ends the Agent's program, and is done when that is gone. */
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
  /** Set when its Project was deleted. */
  gone?: true
}

export interface ChatOptions {
  programs: Pick<Programs, 'toStart'>
  /** Where the programs work. Nothing is ever put there. */
  folder: string
  /** Where conversations are kept. */
  opened: Promise<Pick<Core, 'conversations' | 'onChange'>>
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
    for (const part of answer) if (part.kind === 'action' && part.id === event.id) part.state = event.failed ? 'failed' : 'done'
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

export function openChat({ programs, folder, opened, show, limits }: ChatOptions): Chat {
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
    let ending = await askOnce(conversation, message)
    // Without a session there is none to forget.
    while (ending.state === 'forgotten') {
      conversation.session = null
      message.startsAnew = true
      ending = await askOnce(conversation, message)
    }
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

  /** Starts the program for this message. */
  async function askOnce(conversation: Open, message: ChatMessage) {
    if (closed || conversation.gone) return { state: 'stopped' } as const
    let { session } = conversation
    conversation.running = ask(claudeCode, programs, folder, { text: message.text, session }, (event) => {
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
    return ending
  }

  return {
    conversations: async (projectId) => (await opened).conversations.list(projectId),
    messages: async (id) => (conversations.get(id) ?? await (await opened).conversations.read(id))?.messages ?? [],
    async send({ projectId, conversationId }, text) {
      const conversation = await open(conversationId, projectId)
      return handOver(conversation!, { id: crypto.randomUUID(), text, startsAnew: false, ...notAnswered() })
    },
    async again(id) {
      const conversation = await open(id)
      const last = conversation?.messages.at(-1)
      if (last?.state !== 'failed' && last?.state !== 'interrupted') return 'There is nothing to send again.'
      return handOver(conversation!, { ...last, ...notAnswered() })
    },
    async stop(id) {
      const conversation = conversations.get(id)
      if (!conversation?.running) return
      await conversation.running.stop()
      await conversation.work
    },
    async close() {
      closed = true
      await Promise.all([...conversations.values()].map(({ running, work }) => { void running?.stop(); return work }))
    },
  }
}
