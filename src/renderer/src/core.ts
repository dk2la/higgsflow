import type { ActionInputs } from '../../core/actions'
import type { ModelGroup } from '../../shared/types'
import { follow } from './follow'
import { useStore } from './store'

let follower: ReturnType<typeof follow> | undefined

/** Shows what the core keeps, from now on. */
export function followCore(): void {
  follower = follow(
    window.higgsflow,
    ({ rows }) => useStore.setState({ groups: rows.modelGroups }),
    tell,
  )
}

function tell(error: unknown): void {
  useStore.setState({ notice: error instanceof Error ? error.message : String(error) })
}

let last: Promise<void> = Promise.resolve()

/**
 * Runs an Action as the user and shows why if it is not done. Actions run one after another, and `input` is asked for
 * only when it is the turn of this one: by then the window's copy has the change before it. `null` does nothing.
 */
export function act<Name extends keyof ActionInputs>(action: Name, input: () => ActionInputs[Name] | null): Promise<void> {
  const done = last.then(async () => {
    const now = input()
    if (!now) return
    const outcome = await window.higgsflow.run(action, now)
    if (outcome.ok) follower?.take(outcome.change)
    useStore.setState({ notice: outcome.ok ? null : outcome.reason })
  }).catch(tell)
  last = done
  return done
}

type GroupChange = Partial<Omit<ModelGroup, 'id'>>

/** Changes a Model group from how it is when its turn comes. Does nothing if it is already like that, or gone. */
export const changeGroup = (id: string, change: (group: ModelGroup) => GroupChange): Promise<void> =>
  act('change_model_group', () => {
    const group = useStore.getState().groups.find((each) => each.id === id)
    if (!group) return null
    const wanted = change(group)
    const different = (Object.keys(wanted) as (keyof GroupChange)[]).some((field) => JSON.stringify(wanted[field]) !== JSON.stringify(group[field]))
    return different ? { id, ...wanted } : null
  })
