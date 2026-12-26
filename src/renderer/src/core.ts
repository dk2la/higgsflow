import type { AskedAction } from '../../core/actions'
import type { Outcome } from '../../shared/changes'
import { findProject, useCopy } from './copy'
import { follow } from './follow'
import { useView } from './view'

let follower: ReturnType<typeof follow> | undefined

const wordsOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** Shows what the core keeps, from now on. */
export function followCore(): void {
  follower = follow(
    window.higgsflow,
    ({ rows, lastProjectId }) => {
      // The user goes on where they stopped.
      if (!useCopy.getState().rows) useView.setState({ projectId: lastProjectId })
      useCopy.setState({ rows, failure: null })
    },
    (error) => {
      if (useCopy.getState().rows) useView.setState({ notice: wordsOf(error) })
      else useCopy.setState({ failure: wordsOf(error) })
    },
  )
  void window.higgsflow.refreshModels()
    .catch(() => false)
    .then((fresh) => useCopy.setState({ models: fresh ? 'fresh' : 'remembered' }))
}

/**
 * Sends Actions to the core at once, as one, and says whether they were done. If not, it shows why: on the Node `at`, or
 * above the Board. When it returns, the window's copy has the change. Components use `act` instead, which first sends
 * what was typed.
 */
export async function send(asked: AskedAction[], at?: string): Promise<boolean> {
  const outcome = await window.higgsflow.run(asked).catch((error: unknown): Outcome => ({ ok: false, reason: wordsOf(error) }))
  if (outcome.ok) follower?.take(outcome.change)
  tell(outcome.ok ? null : (outcome.reasons ?? [outcome.reason]), at)
  return outcome.ok
}

/** Shows why something was not done, or with `null` that it now was. */
export function tell(reasons: string[] | null, at?: string): void {
  const shownOnNode = at !== undefined && findProject()?.nodes.some((node) => node.id === at)
  if (reasons && !shownOnNode) return useView.setState({ notice: reasons.join(' ') })
  const { notice, problems } = useView.getState()
  if (!reasons && notice) useView.setState({ notice: null })
  if (at !== undefined && (reasons || problems[at]?.length)) useView.setState({ problems: { ...problems, [at]: reasons ?? [] } })
}
