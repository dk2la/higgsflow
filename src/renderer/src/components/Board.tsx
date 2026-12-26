import {
  Background, BackgroundVariant, Controls, ReactFlow, useNodesInitialized, useReactFlow,
  type Edge, type Node, type OnNodesChange,
} from '@xyflow/react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { KINDS, type BoardNode, type Kind } from '../../../shared/types'
import { addNode, linkNodes, linkToNew, mayLink, removeLinks, removeNodes, updateNode, useProject } from '../store'
import { KIND_COLOR, KIND_LABEL, KindIcon } from './kinds'
import { NodeCard } from './NodeCard'

const nodeTypes = { card: NodeCard }

interface Menu {
  x: number
  y: number
  /** Set when a Link was dropped on empty space: the new Node is linked to it. */
  from: string | null
}

function toCards(nodes: BoardNode[], current: Node[]): Node[] {
  const known = new Map(current.map((card) => [card.id, card]))
  return nodes.map((node) => ({
    ...known.get(node.id),
    id: node.id,
    type: 'card',
    zIndex: 1, // above the Links
    position: { x: node.x, y: node.y },
    data: {},
  }))
}

export function Board() {
  const project = useProject()
  const flow = useReactFlow()
  const [menu, setMenu] = useState<Menu | null>(null)
  const [selectedLinks, setSelectedLinks] = useState<string[]>([])
  // React Flow owns selection, size and position while dragging; the project keeps the final position.
  const [cards, setCards] = useState(() => toCards(project.nodes, []))
  useEffect(() => setCards((current) => toCards(project.nodes, current)), [project.nodes])

  // Show the whole board when it opens. React Flow's own `fitView` acts once the first Node is
  // measured, and on an empty board it would move the view when a Node is added.
  const measured = useNodesInitialized()
  const fitted = useRef(!project.nodes.length)
  useEffect(() => {
    if (!measured || fitted.current) return
    fitted.current = true
    void flow.fitView({ padding: 0.12, maxZoom: 1 })
  }, [measured, flow])

  const edges = useMemo(
    (): Edge[] =>
      project.links.map((link) => ({
        id: link.id,
        source: link.from,
        sourceHandle: 'out',
        target: link.to,
        targetHandle: link.port,
        selected: selectedLinks.includes(link.id),
        style: { stroke: KIND_COLOR[project.nodes.find((node) => node.id === link.from)?.kind ?? 'text'] },
      })),
    [project.links, project.nodes, selectedLinks],
  )
  const onNodesChange: OnNodesChange = useCallback((changes) => setCards((current) => changes.applyTo(current)), [])

  const add = (kind: Kind, at: { x: number; y: number }, from: string | null) => {
    const node = addNode(kind, flow.screenToFlowPosition(at))
    if (from) void linkToNew(from, node)
    setMenu(null)
  }
  const middle = () => {
    const area = document.querySelector('.board')!.getBoundingClientRect()
    // A little apart, so that several added in a row do not hide each other.
    const step = (project.nodes.length % 6) * 28
    return { x: area.x + area.width / 2 - 140 + step, y: area.y + area.height / 3 - 80 + step }
  }

  return (
    <div className="board" onDoubleClick={(event) => {
      if ((event.target as Element).classList.contains('react-flow__pane')) setMenu({ x: event.clientX, y: event.clientY, from: null })
    }}>
      <ReactFlow
        className="dark"
        nodes={cards}
        edges={edges}
        nodeTypes={nodeTypes}
        onNodesChange={onNodesChange}
        onNodeDragStop={(_event, _node, moved) => moved.forEach(({ id, position }) => updateNode(id, position))}
        onNodesDelete={(nodes) => removeNodes(nodes.map((node) => node.id))}
        onEdgesDelete={(deleted) => removeLinks(deleted.map((edge) => edge.id))}
        onEdgesChange={(changes) => setSelectedLinks(changes.applyTo(edges).flatMap((edge) => (edge.selected ? edge.id : [])))}
        isValidConnection={({ source, target, targetHandle }) => mayLink(source, target, targetHandle ?? '')}
        onConnect={({ source, target, targetHandle }) => linkNodes(source, target, targetHandle ?? '')}
        onConnectEnd={(event, connection) => {
          if (connection.toNode || connection.fromHandle?.type !== 'source') return
          const point = 'changedTouches' in event ? event.changedTouches[0]! : event
          setMenu({ x: point.clientX, y: point.clientY, from: connection.fromNode!.id })
        }}
        onPaneClick={() => setMenu(null)}
        onMoveStart={() => setMenu(null)}
        elevateEdgesOnSelect={false}
        connectionRadius={26}
        zoomOnDoubleClick={false}
        deleteKeyCode={['Backspace', 'Delete']}
        minZoom={0.15}
        maxZoom={1.75}
        panOnScroll
      >
        <Background variant={BackgroundVariant.Lines} gap={48} color="rgb(255 255 255 / 3.5%)" />
        <Controls showInteractive={false} />
      </ReactFlow>
      {!project.nodes.length && (
        <div className="empty">
          <h2>Start with a text or an image</h2>
          <p>Double-click anywhere, or use the bar below. Drag from a dot to link nodes.</p>
        </div>
      )}
      <div className="addbar floating" role="toolbar" aria-label="Add a node">
        {KINDS.map((kind) => (
          <button key={kind} onClick={() => add(kind, middle(), null)}><KindIcon kind={kind} />{KIND_LABEL[kind]}</button>
        ))}
      </div>
      {menu && (
        <div className="menu floating" style={{ left: Math.min(menu.x, innerWidth - 170), top: Math.min(menu.y, innerHeight - 190) }}>
          {KINDS.map((kind) => (
            <button key={kind} onClick={() => add(kind, menu, menu.from)}><KindIcon kind={kind} />{KIND_LABEL[kind]}</button>
          ))}
        </div>
      )}
    </div>
  )
}
