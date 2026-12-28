import { useEffect } from 'react'
import { create } from 'zustand'
import { fingerprint } from '../../shared/board'
import type { Price } from '../../shared/credits'
import type { HiggsfieldState } from '../../shared/higgsfield'
import type { BoardNode, Model } from '../../shared/types'
import type { OpenProject } from './copy'
import { checkHiggsfield, useHiggsfield } from './higgsfield'

/** What was last said about a Node. `of` is what the price is for. */
interface Said {
  of: string
  price: Price
}

const usePrices = create<Record<string, Said | undefined>>(() => ({}))

/** The Nodes whose button shows a price now, and what for. */
const shown = new Map<string, string>()
/** What the price of a Node is to be asked for. The same object until somebody asks again. */
const wanted = new Map<string, { of: string }>()

/** Everything a price depends on. */
export const pricedOf = (project: OpenProject, node: BoardNode, model: Model): string => `${node.variants} ${fingerprint(project, node, model)}`

const NOT_READ: Price = { unknown: 'The credits could not be read. Try again.' }

/** One question at a time for each Node: while the user goes on changing it, only the first and the last are asked. */
async function ask(id: string, of: string): Promise<void> {
  const isAsked = wanted.has(id)
  wanted.set(id, { of })
  if (isAsked) return
  for (let now = wanted.get(id); now; now = now === wanted.get(id) ? undefined : wanted.get(id)) {
    const price = await window.higgsflow.price(id).catch(() => NOT_READ)
    // Then what was asked is no longer what the button is for.
    if (now === wanted.get(id)) usePrices.setState({ [id]: { of: now.of, price } })
  }
  wanted.delete(id)
  const said = usePrices.getState()[id]?.price
  // Until now it seemed that all is well with Higgsfield. Looking also finds out when it is again.
  if (said && 'problem' in said && useHiggsfield.getState().state?.problem === null) void checkHiggsfield()
}

/** Asks for the prices of these Nodes again, if their buttons show one. What is known stays meanwhile. */
function askAgain(ids: Iterable<string>): void {
  for (const id of ids) {
    const of = shown.get(id)
    if (of !== undefined) void ask(id, of)
  }
}

/** What generating on this Node takes now, or `null` while that is asked for. */
export function usePrice(id: string, of: string): Price | null {
  const said = usePrices((prices) => prices[id])
  useEffect(() => {
    shown.set(id, of)
    void ask(id, of)
  }, [id, of])
  useEffect(() => () => { shown.delete(id) }, [id])
  return said?.of === of ? said.price : null
}

/**
 * The most the user agreed to by pressing Generate: the number the button showed last. While a new one is asked for, that is the
 * one before, because the core refuses to take more.
 */
export function agreedCredits(id: string): number {
  const price = usePrices.getState()[id]?.price
  return price && 'credits' in price ? price.credits : 0
}

/** When Generate was refused, the core had asked again. So it may know another price, and Credits may be missing. */
export function lookAgain(...ids: string[]): void {
  askAgain(ids)
  void checkHiggsfield()
}

const unknownOnes = () => [...shown.keys()].filter((id) => {
  const price = usePrices.getState()[id]?.price
  return !price || 'unknown' in price
})

/** The core remembers prices as long. */
const HOUR = 60 * 60_000

/** From now on, asks again when a reason why there was no price may be gone, when another workspace pays, and for old prices. */
export function followPrices(): void {
  let askedAll = Date.now()
  const paying = (state: HiggsfieldState | null) => state?.workspaces.find((workspace) => workspace.chosen)?.id
  let paid: string | undefined
  useHiggsfield.subscribe(({ state }, { state: before }) => {
    if (state === before) return
    const pays = paying(state)
    if (pays !== undefined && paid !== undefined && pays !== paid) {
      // They were those of the other one's plan.
      usePrices.setState({}, true)
      askAgain(shown.keys())
    } else if (before?.problem && !state?.problem) askAgain(unknownOnes())
    paid = pays ?? paid
  })
  window.addEventListener('focus', () => {
    const areOld = Date.now() - askedAll > HOUR
    if (areOld) askedAll = Date.now()
    // One may be known now, for example because the user put a file back.
    askAgain(areOld ? shown.keys() : unknownOnes())
  })
}
