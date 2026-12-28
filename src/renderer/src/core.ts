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
    ({ rows, steps, lastProjectId }) => {
      // The user goes on where they stopped.
      if (!useCopy.getState().rows) useView.setState({ projectId: lastProjectId })
      useCopy.setState({ rows, steps, failure: null })
    },
    (error) => {
      if (useCopy.getState().rows) useView.setState({ notice: wordsOf(error) })
      else useCopy.setState({ failure: wordsOf(error) })
    },
  )
  readFromHiggsfield()
}

/** For the start, and for when Higgsfield may answer at last or answer something else. */
export function readFromHiggsfield(): void {
  void readModels()
  void readVoices()
}

/** Has the Models read from Higgsfield, and shows whether that worked. */
async function readModels(): Promise<void> {
  useCopy.setState({ models: 'reading' })
  const fresh = await window.higgsflow.refreshModels().catch(() => false)
  useCopy.setState({ models: fresh ? 'fresh' : 'remembered' })
}

/** The same for the voices. */
export async function readVoices(): Promise<void> {
  useCopy.setState({ voices: 'reading' })
  const fresh = await window.higgsflow.refreshVoices().catch(() => false)
  useCopy.setState({ voices: fresh ? 'fresh' : 'remembered' })
}

/**
 * Sends Actions to the core at once, as one, and says whether they were done. If not, it shows why: on the Node `at`, or
 * above the Board. When it returns, the window's copy has the change. Components use `act` instead, which first sends
 * what was typed.
 */
export const send = async (asked: AskedAction[], at?: string): Promise<boolean> => (await answered(window.higgsflow.run(asked), at)).ok

/** Waits for the core's answer, takes over the change or shows why there is none, and gives the answer. */
export async function answered(asking: Promise<Outcome>, at?: string): Promise<Outcome> {
  const outcome = await asking.catch((error: unknown): Outcome => ({ ok: false, reason: wordsOf(error) }))
  if (outcome.ok) follower?.take(outcome.change)
  tell(outcome.ok ? null : (outcome.reasons ?? [outcome.reason]), at)
  return outcome
}

/** Shows something the user should know, beside what is shown already. */
export const tellToo = (sentences: string[]): void =>
  useView.setState(({ notice }) => ({ notice: [notice, ...sentences].filter(Boolean).join(' ') || null }))

/** Shows why something was not done, or with `null` that it now was. */
export function tell(reasons: string[] | null, at?: string): void {
  const shownOnNode = at !== undefined && findProject()?.nodes.some((node) => node.id === at)
  if (reasons && !shownOnNode) return useView.setState({ notice: reasons.join(' ') })
  const { notice, problems } = useView.getState()
  if (!reasons && notice) useView.setState({ notice: null })
  if (at !== undefined && (reasons || problems[at]?.length)) useView.setState({ problems: { ...problems, [at]: reasons ?? [] } })
}
