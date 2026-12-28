import { inCreditsLeft, inCreditsOrFree, type Price } from '../../../shared/credits'
import { usePayingWorkspace } from '../higgsfield'
import { useView } from '../view'

/** What a button says that a Run takes. */
export function amountOf(price: Price | null): string {
  if (!price) return '… credits'
  if ('unknown' in price) return '? credits'
  return inCreditsOrFree(price.credits)
}

/** Why a button cannot say what a Run takes, or that it takes more than there is. `said` is what is said beside it anyway. */
export function AboutPrice({ price, said, begins = 'Credits not known: ' }: { price: Price | null; said: string[]; begins?: string }) {
  const left = usePayingWorkspace()?.credits ?? null
  if (!price) return null
  if ('credits' in price) {
    return left !== null && price.credits > left ? <div className="note">Not enough credits: you have {inCreditsLeft(left)} left.</div> : null
  }
  if (said.some((reason) => price.unknown.includes(reason))) return null
  const why = `${begins}${price.unknown}`
  if (!price.problem) return <div className="hint">{why}</div>
  return <button className="hint" title="Put this right" onClick={() => useView.setState({ dialog: { type: 'higgsfield' } })}>{why}</button>
}
