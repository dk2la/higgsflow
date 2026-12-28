import { expect, it } from 'vitest'
import { leftOf } from '../../src/shared/budget'
import type { JobState } from '../../src/shared/changes'
import { goesOn } from '../../src/shared/runs'

const BUDGET = { id: 'evening', credits: 10 }
const RUN = { id: 'anna', credits: 2, budgetId: BUDGET.id }

/** What is left of 10 Credits while the one Job of a Run that takes 2 is like this. */
const leftWith = (state: JobState, higgsfieldId: string | null) => leftOf({ budget: BUDGET }, [RUN], [{ runId: RUN.id, state, higgsfieldId }])

/** Every state there is: what is left before Higgsfield gave the Job an id, and after. */
const LEFT: Record<JobState, [withoutId: number, withId: number]> = {
  waiting: [8, 8],
  uploading: [8, 8],
  sending: [8, 8],
  accepted: [8, 8],
  arrived: [8, 8],
  unclear: [8, 8],
  // Higgsfield may have taken it, whatever the user finds there.
  unrecognised: [8, 8],
  // It was never sent, or Higgsfield refused it. With an id, Higgsfield had taken it.
  failed: [10, 8],
}

it.each(Object.entries(LEFT) as [JobState, [number, number]][])('is right for a Job that is %s', (state, left) => {
  expect([leftWith(state, null), leftWith(state, 'job-1')]).toEqual(left)
  // Otherwise an Agent could spend the same Credits twice while the Job waits.
  if (goesOn({ state })) expect(left).toEqual([8, 8])
})
