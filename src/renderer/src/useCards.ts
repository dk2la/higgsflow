import type { Node, NodeChangeset } from '@xyflow/react'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { BoardNode } from '../../shared/types'
import { send } from './core'
import { holdUnsaved } from './unsaved'

type Place = { x: number; y: number }
const PAUSE_MS = 500

/**
 * The Nodes as React Flow draws them. It owns selection, size and position while something is dragged. Where Nodes
 * were put is one Action, on release, or after a short pause when they are moved with the arrow keys.
 */
export function useCards(nodes: BoardNode[]) {
  /** Where the user has put Nodes, until the core has it. */
  const put = useRef(new Map<string, Place>())
  const known = useRef(nodes)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)

  const [cards, setCards] = useState(() => toCards(nodes, [], new Map()))
  useEffect(() => {
    known.current = nodes
    setCards((current) => toCards(nodes, current, put.current))
  }, [nodes])

  const saveMoves = useCallback(async () => {
    clearTimeout(timer.current)
    const moved = [...put.current].filter(([id]) => known.current.some((node) => node.id === id))
    if (!moved.length) return put.current.clear()
    const saved = await send(
      [{ action: 'move_nodes', input: { nodes: moved.map(([id, { x, y }]) => ({ id, x, y })) } }],
      moved.length === 1 ? moved[0]![0] : undefined,
    )
    // One that was moved again meanwhile is still to be saved.
    for (const [id, place] of moved) if (put.current.get(id) === place) put.current.delete(id)
    if (!saved) setCards((current) => toCards(known.current, current, put.current))
  }, [])
  useEffect(() => {
    const release = holdUnsaved(saveMoves)
    return () => { release(); void saveMoves() }
  }, [saveMoves])

  const onNodesChange = useCallback((changes: NodeChangeset) => {
    // A Node disappears when the core has deleted it, not before.
    for (const change of changes.getByType('remove')) changes.remove(change)
    for (const { id, position, dragging } of changes.getByType('position')) {
      if (dragging || !position) continue
      put.current.set(id, position)
      clearTimeout(timer.current)
      timer.current = setTimeout(() => void saveMoves(), PAUSE_MS)
    }
    setCards((current) => changes.applyTo(current))
  }, [saveMoves])

  const select = useCallback((ids: string[]) => setCards((current) => current.map((card) => ({ ...card, selected: ids.includes(card.id) }))), [])
  return { cards, onNodesChange, saveMoves, select }
}

function toCards(nodes: BoardNode[], current: Node[], put: ReadonlyMap<string, Place>): Node[] {
  const known = new Map(current.map((card) => [card.id, card]))
  const cards = nodes.map(({ id, x, y }): Node => {
    const card = known.get(id)
    const position = card?.dragging ? card.position : (put.get(id) ?? { x, y })
    // The same object as before lets React Flow skip it.
    if (card && card.position.x === position.x && card.position.y === position.y) return card
    return { ...card, id, type: 'card', zIndex: 1 /* above the Links */, position, data: {} }
  })
  return cards.length === current.length && cards.every((card, index) => card === current[index]) ? current : cards
}
