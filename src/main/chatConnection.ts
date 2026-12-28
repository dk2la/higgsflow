import { BrowserWindow, ipcMain, shell } from 'electron'
import { CHAT_PROGRAMS, type ChatMessage, type ChatProgram, type SentNode } from '../shared/chat'
import { CHAT_AGAIN, CHAT_CHANGE, CHAT_CONVERSATIONS, CHAT_MESSAGES, CHAT_SEND, CHAT_SIGN_IN, CHAT_STOP, LINK_OPEN } from '../shared/connection'
import type { Chat } from './chat'

/** For `openChat`: shows a message in the window. */
export function showInWindow(conversationId: string, message: ChatMessage): void {
  for (const window of BrowserWindow.getAllWindows()) window.webContents.send(CHAT_CHANGE, conversationId, message)
}

/** Lets the user talk to an Agent in the window. Sending a message is no Action: it changes nothing in a Project, and Agents cannot do it. */
export function connectChat(chat: Chat, unseen: boolean): void {
  ipcMain.handle(CHAT_CONVERSATIONS, (_event, projectId: unknown) => chat.conversations(String(projectId)))
  ipcMain.handle(CHAT_MESSAGES, (_event, id: unknown) => chat.messages(String(id)))
  ipcMain.handle(CHAT_SEND, (_event, to: { projectId: string; conversationId: string; program: ChatProgram }, text: unknown, nodes: SentNode[]) =>
    chat.send(to, String(text), nodes))
  ipcMain.handle(CHAT_AGAIN, (_event, id: unknown, allow: unknown) => chat.again(String(id), allow === true))
  ipcMain.handle(CHAT_STOP, (_event, id: unknown) => chat.stop(String(id)))
  ipcMain.handle(CHAT_SIGN_IN, (_event, asked: unknown) => chat.signIn(CHAT_PROGRAMS.find((id) => id === asked)!))
  ipcMain.on(LINK_OPEN, (_event, address: unknown) => openLink(String(address), unseen))
}

/** Opens a page in the user's browser. An Agent may have written the address, so nothing else is opened. When unseen, it only counts. */
function openLink(address: string, unseen: boolean): void {
  const url = URL.parse(address)
  if (!url || !['https:', 'http:'].includes(url.protocol)) return
  if (unseen) {
    const test = globalThis as { openedLinks?: string[] }
    test.openedLinks = [...(test.openedLinks ?? []), url.href]
  } else void shell.openExternal(url.href)
}
