import { Check } from 'lucide-react'
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'

export interface Item {
  id: string
  /** What the search looks in. */
  text: string
  content: ReactNode
  chosen?: boolean
  pick: () => void
  /** Something else to press at the end of the row. */
  beside?: ReactNode
}
export interface Section {
  title: string
  items: Item[]
  /** Leave out while searching, because the same items are in another section. */
  browseOnly?: boolean
}

/** A list to browse, search, and pick from with the mouse or the arrow keys and Enter. */
export function SearchList({ label, sections, empty }: { label: string; sections: Section[]; empty: string }) {
  const [search, setSearch] = useState('')
  const [active, setActive] = useState(0)
  const listId = useId()
  const list = useRef<HTMLDivElement>(null)
  const words = search.toLowerCase().split(/\s+/).filter(Boolean)
  let count = 0
  const shown = sections
    .filter((section) => !words.length || !section.browseOnly)
    .map((section) => ({
      ...section,
      items: section.items
        .filter((item) => words.every((word) => item.text.toLowerCase().includes(word)))
        .map((item) => ({ ...item, index: count++ })),
    }))
    .filter((section) => section.items.length)
  const at = Math.min(active, count - 1)
  const move = (to: number) => {
    setActive((to + count) % count)
    keyboard.current = true
  }
  // Follow the arrow keys, but do not scroll under the mouse.
  const keyboard = useRef(false)
  useEffect(() => {
    if (keyboard.current) list.current?.querySelector('.current')?.scrollIntoView({ block: 'nearest' })
    keyboard.current = false
  }, [at])

  return (
    <>
      <input
        className="field"
        role="combobox"
        aria-label={label}
        aria-expanded
        aria-controls={listId}
        aria-activedescendant={count ? `${listId}-${at}` : undefined}
        autoFocus
        placeholder={label}
        value={search}
        onChange={(event) => { setSearch(event.target.value); setActive(0) }}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing || !count) return
          if (event.key === 'ArrowDown') move(at + 1)
          else if (event.key === 'ArrowUp') move(at - 1)
          else if (event.key === 'Enter' && !event.metaKey) shown.flatMap((section) => section.items)[at]?.pick()
          else return
          event.preventDefault()
        }}
      />
      <div className="options" role="listbox" id={listId} aria-label={label} ref={list}>
        {shown.map((section, index) => (
          <div key={`${index}-${section.title}`} role="group" aria-label={section.title}>
            <div className="label">{section.title}</div>
            {section.items.map((item) => (
              <div key={item.id} className="option">
                <button
                  id={`${listId}-${item.index}`}
                  role="option"
                  tabIndex={-1}
                  aria-selected={item.chosen ?? false}
                  className={`row ${item.index === at ? 'current' : ''}`}
                  onMouseMove={() => setActive(item.index)}
                  onMouseDown={(event) => event.preventDefault()} // keeps the search field focused
                  onClick={item.pick}
                >
                  {item.content}
                  {item.chosen && <Check />}
                </button>
                {item.beside}
              </div>
            ))}
          </div>
        ))}
        {!count && <div className="label">{words.length ? `Nothing found for “${search}”` : empty}</div>}
      </div>
    </>
  )
}
