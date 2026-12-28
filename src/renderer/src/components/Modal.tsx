import { X } from 'lucide-react'
import type { ReactNode } from 'react'
import { useView } from '../view'
import { useDismiss } from './useDismiss'

export const close = () => useView.setState({ dialog: null })

/**
 * A dialog over the app. Escape and a click outside close it, and so does the button beside the `title`, if it has one. That has the
 * focus at first, unless something in the dialog takes it.
 */
export function Modal({ label, title, children }: { label: string; title?: ReactNode; children: ReactNode }) {
  const root = useDismiss<HTMLDivElement>(true, close)
  return (
    <div className="viewer top">
      <div className="dialog floating" role="dialog" aria-modal="true" aria-label={label} ref={root}>
        {title && <header>{title}<button className="icon" title="Close" autoFocus onClick={close}><X /></button></header>}
        {children}
      </div>
    </div>
  )
}
