import { create } from 'zustand'
import type { UpdateState } from '../../shared/updates'
import { useView } from './view'

/** Which version runs, and what is known about newer ones. `null` until the app has told it. */
export const useUpdates = create<{ state: UpdateState | null }>(() => ({ state: null }))

export const showUpdates = () => useView.setState({ dialog: { type: 'updates' } })

/** Watches what is known about newer versions, from now on. */
export function followUpdates(): void {
  window.higgsflow.onUpdates((state) => useUpdates.setState({ state }))
  window.higgsflow.onShowUpdates(showUpdates)
  // What was told meanwhile is newer.
  void window.higgsflow.updates().then((state) => useUpdates.setState((now) => ({ state: now.state ?? state })))
}
