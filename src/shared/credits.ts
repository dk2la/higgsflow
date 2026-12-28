/** The Credits something takes, or why that is not known, as a sentence for the user. */
export type Price = { credits: number } | { unknown: string }

/** Credits can be fractions such as 0.15, and a computer makes 0.44999999999999996 of three of them. */
const exact = (amount: number): number => Math.round(amount * 1e6) / 1e6

export const creditsFor = (each: number, count: number): number => exact(each * count)
export const sumOfCredits = (amounts: number[]): number => exact(amounts.reduce((sum, amount) => sum + amount, 0))
export const inCredits = (amount: number): string => `${amount} ${amount === 1 ? 'credit' : 'credits'}`
