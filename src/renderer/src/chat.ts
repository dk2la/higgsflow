import { create } from 'zustand'
import type { ChatMessage, ChatProgram, SentNode } from '../../shared/chat'
import { newId } from './actions/act'
import { useView } from './view'

interface ChatView {
  /** The conversation the user is in, by Project. A new one is kept nowhere until its first message. */
  open: Record<string, string>
  /** The program each conversation began with. A new one has none yet. */
  begunWith: Record<string, ChatProgram>
  /** The one the user chose or talked to last, if any. A new conversation begins with it. */
  program: ChatProgram | null
  /** Whether the user is choosing another conversation. */
  choosing: boolean
  /** The window's copy of what was said, by conversation. */
  messages: Record<string, ChatMessage[]>
  /** What the user is writing, by Project. It stays when the panel is closed, and when they go to another conversation. */
  drafts: Record<string, string>
  /** Why the last message was not sent. */
  problem: string | null
}
export const useChat = create<ChatView>(() => ({ open: {}, begunWith: {}, program: null, choosing: false, messages: {}, drafts: {}, problem: null }))

const showMessages = (id: string, change: (messages: ChatMessage[]) => ChatMessage[]) =>
  useChat.setState(({ messages }) => ({ messages: { ...messages, [id]: change(messages[id] ?? []) } }))

const withMessage = (messages: ChatMessage[], message: ChatMessage): ChatMessage[] =>
  messages.some(({ id }) => id === message.id) ? messages.map((each) => (each.id === message.id ? message : each)) : [...messages, message]

/** Keeps the copy of this conversation up to date. Returns a function that stops that. */
export function followChat(conversationId: string): () => void {
  /** What came before the answer to the question below, which may be older. */
  let heard: ChatMessage[] = []
  const stop = window.higgsflow.onChatChange((id, message) => {
    if (id !== conversationId) return
    heard = withMessage(heard, message)
    showMessages(id, (messages) => withMessage(messages, message))
  })
  void window.higgsflow.chatMessages(conversationId).then((messages) => showMessages(conversationId, () => heard.reduce(withMessage, messages)))
  return stop
}

/** Goes on where the user was in this Project: after a start of the app, in the conversation used last. */
export async function openLast(projectId: string): Promise<void> {
  if (useChat.getState().open[projectId]) return
  const [last] = await window.higgsflow.conversations(projectId)
  // The user may have begun one meanwhile.
  if (!useChat.getState().open[projectId]) open(projectId, last?.id ?? newId(), last?.program)
}

const open = (projectId: string, id: string, program?: ChatProgram) =>
  useChat.setState((chat) => ({ open: { ...chat.open, [projectId]: id }, choosing: false, problem: null, ...(program && withProgram(chat, id, program)) }))

const withProgram = ({ begunWith }: ChatView, id: string, program: ChatProgram) => ({ program, begunWith: { ...begunWith, [id]: program } })

/** `program` is the one it began with, unless it is new. */
export function openConversation(projectId: string, id: string, program?: ChatProgram): void {
  open(projectId, id, program)
  useView.setState({ panel: 'chat' })
  focusField()
}

export const newConversation = (projectId: string): void => openConversation(projectId, newId())

/** Lets the user choose among the conversations of the Project, or closes the list. */
export function showConversations(): void {
  const isShown = useView.getState().panel === 'chat' && useChat.getState().choosing
  useChat.setState({ choosing: !isShown })
  useView.setState({ panel: 'chat' })
}

export const write = (projectId: string, text: string): void =>
  useChat.setState(({ drafts }) => ({ drafts: { ...drafts, [projectId]: text }, problem: null }))

/** Sends what the user has written to this program, with these Nodes. */
export async function sendDraft(projectId: string, program: ChatProgram, nodes: SentNode[]): Promise<void> {
  const { drafts, open: { [projectId]: conversationId } } = useChat.getState()
  const text = drafts[projectId]?.trim()
  if (!text || !conversationId) return
  write(projectId, '')
  const problem = await window.higgsflow.sendMessage({ projectId, conversationId, program }, text, nodes)
  if (!problem) return useChat.setState((chat) => withProgram(chat, conversationId, program))
  // It stays with the user, before what they wrote since.
  write(projectId, [text, useChat.getState().drafts[projectId]].filter(Boolean).join('\n'))
  useChat.setState({ problem })
}

/** `allow` lets a version of the program answer that HiggsFlow does not know. */
export async function sendAgain(conversationId: string, allow = false): Promise<void> {
  useChat.setState({ problem: await window.higgsflow.sendAgain(conversationId, allow) })
}

/** Opens the chat with the cursor in it, or closes it. */
export function toggleChat(): void {
  const opens = useView.getState().panel !== 'chat'
  useChat.setState({ choosing: false })
  useView.setState({ panel: opens ? 'chat' : null })
  if (opens) focusField()
}

/** By the next frame it is drawn. */
const focusField = () => requestAnimationFrame(() => document.querySelector<HTMLElement>('.composer textarea')?.focus())
