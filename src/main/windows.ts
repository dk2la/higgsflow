import { BrowserWindow } from 'electron'

/** Tells every window. */
export function toWindows(channel: string, ...content: unknown[]): void {
  for (const window of BrowserWindow.getAllWindows()) window.webContents.send(channel, ...content)
}
