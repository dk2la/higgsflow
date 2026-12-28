import type { HiggsfieldProblem } from './higgsfield'

/**
 * The Credits something takes, or why that is not known, as a sentence for the user. With `problem` the reason is how things
 * stand with Higgsfield, so the price can be known later without a change on the Board.
 */
export type Price = { credits: number } | { unknown: string; problem?: HiggsfieldProblem['kind'] }

/** Credits can be fractions such as 0.15, and a computer makes 0.44999999999999996 of three of them. */
const exact = (amount: number): number => Math.round(amount * 1e6) / 1e6

export const creditsFor = (each: number, count: number): number => exact(each * count)
export const sumOfCredits = (amounts: number[]): number => exact(amounts.reduce((sum, amount) => sum + amount, 0))
export const inCredits = (amount: number): string => `${amount} ${amount === 1 ? 'credit' : 'credits'}`
/** For what generating takes. Higgsfield names 0 for what a plan has for free. */
export const inCreditsOrFree = (amount: number): string => (amount === 0 ? 'free' : inCredits(amount))
/** For what is left, which Higgsfield counts with many decimals. Never says more than there is. */
export const inCreditsLeft = (amount: number): string => inCredits(Math.floor(exact(amount * 100)) / 100)
