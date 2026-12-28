import { BrowserWindow, ipcMain, shell } from 'electron'
import type { ChatMessage } from '../shared/chat'
import { CHAT_AGAIN, CHAT_CHANGE, CHAT_MESSAGES, CHAT_SEND, CHAT_STOP, LINK_OPEN } from '../shared/connection'
import type { Chat } from './chat'

/** For `openChat`: shows a message in the window. */
export function showInWindow(projectId: string, message: ChatMessage): void {
  for (const window of BrowserWindow.getAllWindows()) window.webContents.send(CHAT_CHANGE, projectId, message)
}

/** Lets the user talk to an Agent in the window. Sending a message is no Action: it changes nothing in a Project, and Agents cannot do it. */
export function connectChat(chat: Chat, unseen: boolean): void {
  ipcMain.handle(CHAT_MESSAGES, (_event, projectId: unknown) => chat.messages(String(projectId)))
  ipcMain.handle(CHAT_SEND, (_event, projectId: unknown, text: unknown) => chat.send(String(projectId), String(text)))
  ipcMain.handle(CHAT_AGAIN, (_event, projectId: unknown) => chat.again(String(projectId)))
  ipcMain.handle(CHAT_STOP, (_event, projectId: unknown) => chat.stop(String(projectId)))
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
