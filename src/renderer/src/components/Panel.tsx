import { X } from 'lucide-react'
import type { ComponentProps, ReactNode } from 'react'
import { useView } from '../view'

interface PanelProps {
  title: string
  /** For one with whole sentences in it. */
  wide?: boolean
  action?: ReactNode
  children: ReactNode
  /** Stays below what is scrolled. */
  foot?: ReactNode
  /** For the part that is scrolled. */
  scroll?: ComponentProps<'div'>
}

export function Panel({ title, wide, action, children, foot, scroll }: PanelProps) {
  return (
    <aside className={wide ? 'panel wide' : 'panel'} aria-label={title}>
      <header>
        {title}
        <span>
          {action}
          <button className="icon" title="Close" onClick={() => useView.setState({ panel: null })}><X /></button>
        </span>
      </header>
      <div className="scroll" {...scroll}>{children}</div>
      {foot && <footer>{foot}</footer>}
    </aside>
  )
}
