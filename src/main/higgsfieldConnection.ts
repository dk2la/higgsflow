import { app, ipcMain } from 'electron'
import {
  HIGGSFIELD_CHOOSE_WORKSPACE, HIGGSFIELD_SIGN_IN, HIGGSFIELD_STATE, HIGGSFIELD_STOP_SIGNING_IN,
} from '../shared/connection'
import type { HiggsfieldState } from '../shared/higgsfield'
import type { higgsfieldCli } from './higgsfield'

/**
 * Lets the window show how things stand with Higgsfield, and the user put them right. This changes nothing in a Project and
 * belongs to the user's account, so it is no Action, which Agents could do. `forgetPrices` is called when another workspace pays from
 * now on, wherever it was chosen: its plan may have other prices.
 */
export function connectHiggsfield(
  higgsfield: Pick<ReturnType<typeof higgsfieldCli>, 'state' | 'signIn' | 'chooseWorkspace'>, forgetPrices: () => Promise<void>,
): void {
  const reasonOf = (error: unknown) => (error instanceof Error ? error.message : String(error))
  /** Ends the sign-in that waits for the user. */
  let stop = new AbortController()

  /** The workspace that paid when somebody last looked. */
  let paying: string | undefined
  ipcMain.handle(HIGGSFIELD_STATE, async (): Promise<HiggsfieldState> => {
    const state = await higgsfield.state()
    const chosen = state.workspaces.find((workspace) => workspace.chosen)?.id
    if (chosen !== undefined && chosen !== paying) {
      // Before the window hears of it, and asks for prices again.
      if (paying !== undefined) await forgetPrices()
      paying = chosen
    }
    return state
  })
  ipcMain.handle(HIGGSFIELD_SIGN_IN, async (): Promise<string | null> => {
    // The browser page of an earlier one may be closed already.
    stop.abort()
    const { signal } = (stop = new AbortController())
    return higgsfield.signIn(signal).then(() => null, (error: unknown) => (signal.aborted ? null : reasonOf(error)))
  })
  ipcMain.handle(HIGGSFIELD_STOP_SIGNING_IN, () => stop.abort())
  ipcMain.handle(HIGGSFIELD_CHOOSE_WORKSPACE, (_event, id: unknown): Promise<string | null> =>
    higgsfield.chooseWorkspace(id).then(() => null, reasonOf))
  // Nobody would end it later.
  app.on('will-quit', () => stop.abort())
}
