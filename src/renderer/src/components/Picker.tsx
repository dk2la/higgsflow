import { ChevronDown } from 'lucide-react'
import type { ReactNode } from 'react'
import { SearchList, type Section } from './SearchList'
import { useDismiss } from './useDismiss'

interface Picking {
  open: boolean
  show: (open: boolean) => void
  title: string
  /** What the search looks in. */
  label: string
  /** Asked for only while the list is open: there can be hundreds of rows, and every Node has a field. */
  sections: () => Section[]
  empty: string
  /** What is chosen now. */
  children: ReactNode
}

/** A field that opens a list to search in and pick from. */
export function Picker({ open, show, title, label, sections, empty, children }: Picking) {
  const root = useDismiss<HTMLDivElement>(open, () => show(false))
  return (
    <div className="anchor nodrag nowheel" ref={root}>
      <button className="field picker" aria-expanded={open} title={title} onClick={() => show(!open)}>
        {children}
        <ChevronDown />
      </button>
      {open && (
        <div className="popover floating">
          <SearchList label={label} sections={sections()} empty={empty} />
        </div>
      )}
    </div>
  )
}
