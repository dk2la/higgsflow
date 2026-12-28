import type { AskedAction } from '../../core/actions'
import type { Change, Outcome } from '../../shared/changes'
import { messageOf } from '../../shared/messageOf'
import { findProject, useCopy } from './copy'
import { follow } from './follow'
import { useView } from './view'

let follower: ReturnType<typeof follow> | undefined

/** Shows what the core keeps, from now on. */
export function followCore(): void {
  follower = follow(
    window.higgsflow,
    ({ rows, steps, startedBy, lastProjectId }) => {
      // The user goes on where they stopped.
      if (!useCopy.getState().rows) useView.setState({ projectId: lastProjectId })
      useCopy.setState({ rows, steps, startedBy, failure: null })
    },
    (error) => {
      if (useCopy.getState().rows) useView.setState({ notice: messageOf(error) })
      else useCopy.setState({ failure: messageOf(error) })
    },
  )
}

/** Has the Models read from Higgsfield, and shows whether that worked. */
export async function readModels(): Promise<void> {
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

/** The core's answer, or why there is none. */
export const answerTo = <Answer>(asking: Promise<Answer>): Promise<Answer | { ok: false; reason: string }> =>
  asking.catch((error: unknown) => ({ ok: false as const, reason: messageOf(error) }))

/** Takes over the changes now that the core will tell of soon. */
export function takeOver({ change, others = [] }: { change: Change; others?: Change[] }): void {
  for (const each of [change, ...others]) follower?.take(each)
}

/** Waits for the core's answer, takes over the change or shows why there is none, and gives the answer. */
export async function answered(asking: Promise<Outcome>, at?: string): Promise<Outcome> {
  const outcome: Outcome = await answerTo(asking)
  if (outcome.ok) takeOver(outcome)
  tell(outcome.ok ? null : (outcome.reasons ?? [outcome.reason]), at)
  // Where the user can put it right. It may be what they skipped at the first start.
  if (!outcome.ok && outcome.problem) useView.setState({ dialog: { type: 'higgsfield' } })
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

/** Shows what is being done as long as it takes. The user can go on meanwhile. */
export async function whileShowing(what: string, work: Promise<boolean>): Promise<boolean> {
  useView.setState(({ working }) => ({ working: [...working, what] }))
  try {
    return await work
  } finally {
    useView.setState(({ working }) => ({ working: working.toSpliced(working.indexOf(what), 1) }))
  }
}

/** Shows for a moment what became of something that took long. */
export function showReady(ready: string): void {
  useView.setState({ ready })
  setTimeout(() => { if (useView.getState().ready === ready) useView.setState({ ready: null }) }, 6000)
}
