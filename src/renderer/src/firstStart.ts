import { showReady } from './actions/projectFiles'
import { useHiggsfield } from './higgsfield'
import { useView } from './view'

/** The user still has to be led through what HiggsFlow needs, or to skip it. */
let isDue = false

/** It is not shown again, also not at the next start. */
export function endFirstStart(): void {
  isDue = false
  useView.setState({ firstStart: false })
  window.higgsflow.endFirstStart()
}

/** From now on, leads a new user through what is missing, until nothing is. Whoever has everything already sees nothing of it. */
export async function followFirstStart(): Promise<void> {
  isDue = await window.higgsflow.isFirstStartDue()
  useHiggsfield.subscribe(({ state }) => {
    if (!isDue || !state) return
    if (state.problem) return useView.setState({ firstStart: true })
    if (useView.getState().firstStart) showReady('HiggsFlow is connected to Higgsfield.')
    endFirstStart()
  })
}
