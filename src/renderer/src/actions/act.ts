import type { ActionInputs, AskedAction } from '../../../core/actions'
import { send } from '../core'
import { saveNow } from '../unsaved'

/** Runs an Action as the user, after saving what they typed. See `send` for what happens when it is refused. */
export const act = <Name extends keyof ActionInputs>(action: Name, input: ActionInputs[Name], at?: string): Promise<boolean> =>
  actTogether([{ action, input } as AskedAction], at)

/** Several Actions that are done, and undone, as one. They must concern the same Project. */
export function actTogether(asked: AskedAction[], at?: string): Promise<boolean> {
  // The core does things in the order they are sent, so there is no need to wait.
  void saveNow()
  return send(asked, at)
}

/** Ids are chosen here, so that Actions sent together can refer to what one of them creates. */
export const newId = (): string => crypto.randomUUID()
