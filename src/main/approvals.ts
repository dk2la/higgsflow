import { BrowserWindow, ipcMain, Notification } from 'electron'
import type { Core } from '../core'
import { pricesOf, questionOf, type Answered, type Approval } from '../shared/approvals'
import type { Actor } from '../shared/changes'
import { APPROVALS_APPROVE, APPROVALS_CHANGE, APPROVALS_DECLINE, APPROVALS_FOLLOW, APPROVALS_SHOW } from '../shared/connection'
import { noteError } from '../shared/errorNotes'

const USER: Actor = { kind: 'user' }

const toWindows = (message: string, content: unknown): void => {
  for (const window of BrowserWindow.getAllWindows()) window.webContents.send(message, content)
}

/**
 * Lets the user decide in the window what Agents ask for. If the user is in another program, the Mac tells them, and a click there
 * leads to the Nodes. When unseen, the Mac tells nothing: a test finds in `notifications` what it would.
 */
export function connectApprovals(opening: Promise<Core>, bringForward: () => void, unseen: boolean): { close(): Promise<void> } {
  /** What was asked before, with the notification if there was one. */
  let told = new Map<string, { close(): void } | null>()
  function tell(approvals: Approval[]): void {
    const isInFront = BrowserWindow.getAllWindows().some((window) => window.isFocused())
    const waiting = approvals.filter(({ state }) => state === 'waiting')
    const next = new Map(waiting.map((approval) => [approval.id, told.has(approval.id) ? told.get(approval.id)! : isInFront ? null : notify(approval)]))
    for (const [id, notification] of told) if (!next.has(id)) notification?.close()
    told = next
  }
  const notify = (approval: Approval) => showNotification(
    questionOf(approval), approval.about === 'credits' ? pricesOf(approval) : 'Nothing is deleted before you approve it.',
    () => { bringForward(); toWindows(APPROVALS_SHOW, approval.id) }, unseen,
  )

  const answer = (work: (core: Core) => Answered | Promise<Answered>): Promise<Answered> =>
    opening.then(work).catch((error: unknown) => ({ ok: false, reason: error instanceof Error ? error.message : String(error) }))
  ipcMain.handle(APPROVALS_APPROVE, (_event, id: unknown) => answer((core) => core.approve(USER, String(id))))
  ipcMain.handle(APPROVALS_DECLINE, (_event, id: unknown, why: unknown) => answer((core) => core.decline(USER, String(id), String(why))))
  const opened = opening.then((core) => {
    core.onApprovals((approvals) => { toWindows(APPROVALS_CHANGE, approvals); tell(approvals) })
    return core
  })
  // If the data cannot be opened, nobody asks for anything, and the window says why.
  opened.catch(() => {})
  ipcMain.on(APPROVALS_FOLLOW, ({ sender }) => {
    opened.then((core) => { if (!sender.isDestroyed()) sender.send(APPROVALS_CHANGE, core.approvals()) }, () => {})
  })
  return {
    // Nothing waits any more once the app is closed.
    close: async () => tell([]),
  }
}

function showNotification(title: string, body: string, click: () => void, unseen: boolean): { close(): void } {
  if (unseen) {
    const test = globalThis as { notifications?: object[] }
    const shown = { title, body, click, closed: false }
    test.notifications = [...(test.notifications ?? []), shown]
    return { close: () => { shown.closed = true } }
  }
  const notification = new Notification({ title, body })
  notification.on('click', click)
  // The Approval is still in the window. The Mac shows nothing for an app without a signature.
  notification.on('failed', (_event, error) => noteError('The Mac did not show a notification', new Error(error)))
  notification.show()
  return notification
}
