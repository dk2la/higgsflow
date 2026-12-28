import { expect, it } from 'vitest'
import { needAllowed } from '../../src/core/actions/action'
import { AGENT, USER } from './helper'

it('lets no Agent do what only the user may do', () => {
  // Asked of the rule itself as long as no Action is for the user only.
  expect(() => needAllowed(AGENT, { userOnly: true })).toThrow('Only the user can do this. Ask them to do it in HiggsFlow.')
  needAllowed(USER, { userOnly: true })
})
