import type { ReactNode } from 'react'
import { useView } from '../view'
import { useDismiss } from './useDismiss'

export const close = () => useView.setState({ dialog: null })

/** A dialog over the app. Escape and a click outside close it. */
export function Modal({ label, children }: { label: string; children: ReactNode }) {
  const root = useDismiss<HTMLDivElement>(true, close)
  return (
    <div className="viewer top">
      <div className="dialog floating" role="dialog" aria-modal="true" aria-label={label} ref={root}>{children}</div>
    </div>
  )
}
