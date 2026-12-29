import {
  Background, BackgroundVariant, Controls, ReactFlow, useReactFlow,
  type Edge, type ReactFlowInstance,
} from '@xyflow/react'
import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { KIND_NAMES } from '../../../shared/names'
import { KINDS, type Kind } from '../../../shared/types'
import { addAtPointer, KIND_KEY, pointer, WHOLE_BOARD } from '../commands'
import { addLinkedNode, linkNodes, mayLink, removeSelected } from '../actions/links'
import { addNode } from '../actions/nodes'
import { assetToBoard, fileToBoard } from '../actions/results'
import { useProject } from '../copy'
import { useCards } from '../useCards'
import { useView } from '../view'
import { stopFollowing, useWatching } from '../watching'
import { AgentsAtWork } from './AgentsAtWork'
import { Keys } from './Dialogs'
import { KIND_COLOR, KindIcon } from './kinds'
import { NodeCard } from './NodeCard'

/** React Flow tells a card where it is, too, at every step while it is moved. It shows nothing of that. */
const nodeTypes = { card: memo(NodeCard, (before, now) => before.id === now.id) }

interface Menu {
  x: number
  y: number
  /** Set when a Link was dropped on empty space: the new Node is linked to it. */
  from: string | null
}

/** Waits until the pictures on the Board are drawn and React Flow has measured their Nodes again. */
async function picturesShown(): Promise<void> {
  const images = [...document.querySelectorAll<HTMLImageElement>('.board img')]
  await Promise.all(images.filter((image) => !image.src || !image.complete).map((image) => new Promise((done) => {
    image.addEventListener('load', done, { once: true })
    image.addEventListener('error', done, { once: true })
    setTimeout(done, 2000)
  })))
  for (let frame = 0; frame < 2; frame++) await new Promise((done) => requestAnimationFrame(done))
}

/** Moves the view only if one of the Nodes is not completely in it. Says whether it did. */
function bringIntoView(flow: ReactFlowInstance, ids: string[]): boolean {
  const area = document.querySelector('.board')!.getBoundingClientRect()
  const visible = ids.flatMap((id) => elementOf(id)?.getBoundingClientRect() ?? [])
    .every((box) => box.left >= area.left && box.right <= area.right && box.top >= area.top && box.bottom <= area.bottom)
  if (!visible) void flow.fitView({ nodes: ids.map((id) => ({ id })), ...WHOLE_BOARD, maxZoom: flow.getZoom(), duration: 200 })
  return !visible
}
const elementOf = (id: string) => document.querySelector(`.react-flow__node[data-id="${id}"]`)

/** Whether the user types in a Node. The field would scroll the Board back to it. */
const isTyping = () => document.activeElement?.matches('.board :is(input, textarea, select)') ?? false

export function Board() {
  const project = useProject()
  const flow = useReactFlow()
  const [menu, setMenu] = useState<Menu | null>(null)
  const [selectedLinks, setSelectedLinks] = useState<string[]>([])
  const { cards, onNodesChange, saveMoves, select } = useCards(project.nodes)

  // Show the whole board when it opens. React Flow's own `fitView` acts once the first Node is
  // measured, and on an empty board it would move the view when a Node is added.
  // React Flow would still speak of the Nodes of the Project that was open before.
  const measured = cards.every((card) => card.measured)
  const fitted = useRef(!project.nodes.length)
  const touched = useRef(false)
  /** Whether the user holds something on the Board, such as a Node they are moving. */
  const holding = useRef(false)
  useEffect(() => {
    if (!measured || fitted.current) return
    fitted.current = true
    void flow.fitView(WHOLE_BOARD)
    // Pictures come a moment later and make their Nodes taller. Fit once more, unless the user has begun to do something.
    let here = true
    void picturesShown().then(() => { if (here && !touched.current) void flow.fitView(WHOLE_BOARD) })
    return () => { here = false }
  }, [measured, flow])

  // Select a Node that was just added or looked up, bring it into view, and let the user type in it.
  const added = useView((state) => state.added)
  const isThere = cards.some((card) => card.id === added?.id)
  useEffect(() => {
    if (added && isThere) select([added.id])
  }, [added, isThere, select])
  const ready = cards.some((card) => card.id === added?.id && card.measured)
  useEffect(() => {
    if (!added || !ready) return
    useView.setState({ added: null })
    if (bringIntoView(flow, [added.id])) stopFollowing()
    if (added.edit) elementOf(added.id)?.querySelector<HTMLElement>('textarea')?.focus({ preventScroll: true })
  }, [added, ready, flow])

  // The same for Nodes that undo or redo changed.
  const changed = useView((state) => state.changed)
  const shown = changed?.filter((id) => cards.some((card) => card.id === id && card.measured))
  const areShown = changed !== null && shown?.length === changed.length
  useEffect(() => {
    if (!changed || !areShown) return
    useView.setState({ changed: null })
    select(changed)
    setSelectedLinks([])
    // By the next frame they are drawn where undo put them.
    requestAnimationFrame(() => { if (bringIntoView(flow, changed)) stopFollowing() })
  }, [changed, areShown, select, flow])

  // What the Agent changed that the user follows is only brought into view: the selection and the cursor stay with the user.
  const goTo = useWatching((watching) => watching.goTo)
  const canGo = goTo?.every((id) => cards.some((card) => card.id === id && card.measured))
  useEffect(() => {
    if (!goTo || !canGo) return
    useWatching.setState({ goTo: null })
    requestAnimationFrame(() => { if (!isTyping() && !holding.current) bringIntoView(flow, goTo) })
  }, [goTo, canGo, flow])
  useEffect(() => {
    const letGo = () => { holding.current = false }
    window.addEventListener('pointerup', letGo, true)
    window.addEventListener('pointercancel', letGo, true)
    return () => {
      window.removeEventListener('pointerup', letGo, true)
      window.removeEventListener('pointercancel', letGo, true)
    }
  }, [])

  const edges = useMemo((): Edge[] => {
    const kinds = new Map(project.nodes.map(({ id, kind }) => [id, kind]))
    return project.links.map((link) => ({
      id: link.id,
      source: link.from,
      sourceHandle: 'out',
      target: link.to,
      targetHandle: link.port,
      selected: selectedLinks.includes(link.id),
      style: { stroke: KIND_COLOR[kinds.get(link.from) ?? 'text'] },
    }))
  }, [project.links, project.nodes, selectedLinks])

  const add = (kind: Kind, at: { x: number; y: number }, from: string | null) => {
    const place = flow.screenToFlowPosition(at)
    void (from ? addLinkedNode(kind, place, from) : addNode(kind, place))
    setMenu(null)
  }
  const covered = useView((state) => Boolean(state.dialog || state.viewing))

  return (
    <div
      className="board"
      onPointerDownCapture={() => { touched.current = true; holding.current = true }}
      onWheelCapture={() => { touched.current = true }}
      onKeyDownCapture={() => { touched.current = true }}
      onPointerMove={(event) => { pointer.current = { x: event.clientX, y: event.clientY } }}
      onPointerLeave={() => { pointer.current = null }}
      onDoubleClick={(event) => {
        if ((event.target as Element).classList.contains('react-flow__pane')) setMenu({ x: event.clientX, y: event.clientY, from: null })
      }}
      onDragOver={(event) => {
        if ((event.target as Element).classList.contains('react-flow__pane')) event.preventDefault()
      }}
      onDrop={(event) => {
        if (!(event.target as Element).classList.contains('react-flow__pane')) return
        event.preventDefault()
        const at = flow.screenToFlowPosition({ x: event.clientX, y: event.clientY })
        const { dragging } = useView.getState()
        const file = event.dataTransfer.files[0]
        if (dragging) void assetToBoard(dragging, at)
        else if (file) void fileToBoard(file, at)
      }}
    >
      <ReactFlow
        className="dark"
        nodes={cards}
        edges={edges}
        nodeTypes={nodeTypes}
        onNodesChange={onNodesChange}
        onNodeDragStop={() => void saveMoves()}
        onDelete={({ nodes, edges: links }) => removeSelected(nodes.map((node) => node.id), links)}
        onEdgesChange={(changes) => setSelectedLinks(changes.applyTo(edges).flatMap((edge) => (edge.selected ? edge.id : [])))}
        isValidConnection={({ source, target, targetHandle }) => mayLink(source, target, targetHandle ?? '')}
        onConnect={({ source, target, targetHandle }) => void linkNodes(source, target, targetHandle ?? '')}
        onConnectEnd={(event, connection) => {
          if (connection.toNode || connection.fromHandle?.type !== 'source') return
          const point = 'changedTouches' in event ? event.changedTouches[0]! : event
          setMenu({ x: point.clientX, y: point.clientY, from: connection.fromNode!.id })
        }}
        onPaneClick={() => setMenu(null)}
        onMoveStart={(event) => {
          setMenu(null)
          // There is no event when the app moves the view.
          if (event) stopFollowing()
        }}
        elevateEdgesOnSelect={false}
        connectionRadius={26}
        zoomOnDoubleClick={false}
        deleteKeyCode={covered ? null : ['Backspace', 'Delete']}
        minZoom={0.15}
        maxZoom={1.75}
        panOnScroll
      >
        <Background variant={BackgroundVariant.Lines} gap={48} color="rgb(255 255 255 / 3.5%)" />
        <Controls showInteractive={false} onZoomIn={stopFollowing} onZoomOut={stopFollowing} onFitView={stopFollowing} />
      </ReactFlow>
      {!project.nodes.length && (
        <div className="empty">
          <h2>Start with a text or an image</h2>
          <p>Press T or I, double-click anywhere, or use the bar below. Drag from a dot to link nodes.</p>
        </div>
      )}
      <AgentsAtWork />
      <div className="addbar floating" role="toolbar" aria-label="Add a node">
        {KINDS.map((kind) => (
          <button key={kind} onClick={() => addAtPointer(flow, kind, null)}><KindIcon kind={kind} />{KIND_NAMES[kind]}<Keys keys={KIND_KEY[kind]} /></button>
        ))}
      </div>
      {menu && (
        <div className="menu floating" style={{ left: Math.min(menu.x, innerWidth - 170), top: Math.min(menu.y, innerHeight - 190) }}>
          {KINDS.map((kind) => (
            <button key={kind} onClick={() => add(kind, menu, menu.from)}><KindIcon kind={kind} />{KIND_NAMES[kind]}</button>
          ))}
        </div>
      )}
    </div>
  )
}
