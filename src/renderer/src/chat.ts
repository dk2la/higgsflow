import { create } from 'zustand'
import type { ChatMessage } from '../../shared/chat'
import { useView } from './view'

interface ChatView {
  /** The window's copy of what was said, by Project. */
  messages: Record<string, ChatMessage[]>
  /** What the user is writing, by Project. It stays when the panel is closed. */
  drafts: Record<string, string>
}
export const useChat = create<ChatView>(() => ({ messages: {}, drafts: {} }))

const showMessages = (projectId: string, change: (messages: ChatMessage[]) => ChatMessage[]) =>
  useChat.setState(({ messages }) => ({ messages: { ...messages, [projectId]: change(messages[projectId] ?? []) } }))

/** Keeps the copy of this Project up to date. Returns a function that stops that. */
export function followChat(projectId: string): () => void {
  const stop = window.higgsflow.onChatChange((id, message) => showMessages(id, (messages) =>
    messages.some((each) => each.id === message.id) ? messages.map((each) => (each.id === message.id ? message : each)) : [...messages, message]))
  void window.higgsflow.chatMessages(projectId).then((messages) => showMessages(projectId, () => messages))
  return stop
}

export const write = (projectId: string, text: string): void =>
  useChat.setState(({ drafts }) => ({ drafts: { ...drafts, [projectId]: text } }))

/** Sends what the user has written. */
export async function sendDraft(projectId: string): Promise<void> {
  const text = useChat.getState().drafts[projectId]?.trim()
  if (!text) return
  write(projectId, '')
  // It stays with the user if the Agent is still working.
  if (!(await window.higgsflow.sendMessage(projectId, text))) write(projectId, text)
}

/** Opens the chat with the cursor in it, or closes it. */
export function toggleChat(): void {
  const opens = useView.getState().panel !== 'chat'
  useView.setState({ panel: opens ? 'chat' : null })
  // By the next frame it is drawn.
  if (opens) requestAnimationFrame(() => document.querySelector<HTMLElement>('.composer textarea')?.focus())
}
