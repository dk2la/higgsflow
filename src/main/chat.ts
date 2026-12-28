import type { AnswerPart, ChatMessage } from '../shared/chat'
import { ask, type AgentEvent, type Limits, type Running } from './chatRunner'
import { claudeCode } from './claudeCode'
import type { Programs } from './programs'

/** What the user and an Agent say to each other, for each Project. It lasts until the app quits. */
export interface Chat {
  /** Oldest first. */
  messages(projectId: string): ChatMessage[]
  /** Hands a message to the Agent. False if it is still working on the one before. */
  send(projectId: string, text: string): boolean
  /** Hands over the newest message once more, if it failed. Its answer begins anew. */
  again(projectId: string): boolean
  /** Ends the Agent's program, and is done when that is gone. */
  stop(projectId: string): Promise<void>
  /** Ends all that is running. Nothing of it continues later. */
  close(): Promise<void>
}

interface Conversation {
  messages: ChatMessage[]
  /** The program's own name for it, once something was said in it that is worth going on from. */
  session: string | null
  running: Running | null
}

export interface ChatOptions {
  programs: Pick<Programs, 'toStart'>
  /** Where the programs work. Nothing is ever put there. */
  folder: string
  /** Told a message when it is new or different, a moment later: a program writes dozens of words in a millisecond. */
  show?(projectId: string, message: ChatMessage): void
  limits?: Limits
}
const MOMENT_MS = 40

const notAnswered = (): Omit<ChatMessage, 'id' | 'text'> => ({ answer: [], state: 'working', problem: null, until: null, notes: [] })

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

export function openChat({ programs, folder, show, limits }: ChatOptions): Chat {
  const conversations = new Map<string, Conversation>()
  /** The messages that are shown in a moment. */
  const waiting = new Set<ChatMessage>()
  let closed = false

  const conversationOf = (projectId: string): Conversation => {
    let conversation = conversations.get(projectId)
    if (!conversation) conversations.set(projectId, (conversation = { messages: [], session: null, running: null }))
    return conversation
  }

  function changed(projectId: string, message: ChatMessage): void {
    if (!show || waiting.has(message)) return
    waiting.add(message)
    setTimeout(() => { waiting.delete(message); show(projectId, message) }, MOMENT_MS)
  }

  async function answer(projectId: string, message: ChatMessage): Promise<void> {
    const conversation = conversationOf(projectId)
    let { session } = conversation
    const running = ask(claudeCode, programs, folder, { text: message.text, session }, (event) => {
      if (event.type === 'started') ({ session, notes: message.notes } = event)
      else {
        // Not earlier, because the program may not have kept a conversation in which nothing was said.
        conversation.session = session
        addTo(message.answer, event)
      }
      changed(projectId, message)
    }, limits)
    conversation.running = running
    changed(projectId, message)
    const ending = await running.over
    conversation.running = null
    for (const part of message.answer) if (part.kind === 'action' && part.state === 'running') part.state = 'failed'
    Object.assign(message, ending)
    changed(projectId, message)
  }

  async function stop(projectId: string): Promise<void> {
    await conversations.get(projectId)?.running?.stop()
  }

  return {
    messages: (projectId) => conversations.get(projectId)?.messages ?? [],
    send(projectId, text) {
      const { messages, running } = conversationOf(projectId)
      if (closed || running) return false
      const message: ChatMessage = { id: crypto.randomUUID(), text, ...notAnswered() }
      messages.push(message)
      void answer(projectId, message)
      return true
    },
    again(projectId) {
      const message = conversations.get(projectId)?.messages.at(-1)
      if (closed || message?.state !== 'failed') return false
      void answer(projectId, Object.assign(message, notAnswered()))
      return true
    },
    stop,
    async close() {
      closed = true
      await Promise.all([...conversations.keys()].map(stop))
    },
  }
}
