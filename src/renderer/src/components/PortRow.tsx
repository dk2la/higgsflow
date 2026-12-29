import { Handle, Position } from '@xyflow/react'
import { Plus, X } from 'lucide-react'
import { useRef, useState } from 'react'
import { assetsOf, linkedAssets } from '../../../shared/board'
import type { BoardOfRows } from '../../../shared/boardOf'
import { KIND_NAMES } from '../../../shared/names'
import type { Port } from '../../../shared/ports'
import type { BoardNode, Model, Result } from '../../../shared/types'
import { attach, detach } from '../actions/links'
import { addFile } from '../actions/results'
import { useProject } from '../copy'
import { OWN_FILES } from '../ownFiles'
import { useView } from '../view'
import { Thumb } from './Media'
import { useDismiss } from './useDismiss'

/** Everything in the Project that fits the Port, Assets first. Picking a new Result keeps it. */
function AssetPicker({ node, port, close }: { node: BoardNode; port: Port; close: () => void }) {
  const project = useProject()
  const file = useRef<HTMLInputElement>(null)
  const own = OWN_FILES[port.kind]
  const root = useDismiss<HTMLDivElement>(true, close)
  const taken = node.attached?.[port.id] ?? []
  const fits = project.results.filter((result) => result.kind === port.kind && !taken.includes(result.id)).toReversed()
  const section = (title: string, results: Result[]) => results.length > 0 && (
    <>
      <div className="label">{title}</div>
      <div className="thumbs">
        {results.map((result) => (
          <button key={result.id} className="thumb" title={result.name} onClick={() => { void attach(node.id, result.id, port.id); close() }}>
            <Thumb result={result} />
          </button>
        ))}
      </div>
    </>
  )
  return (
    <div className="popover floating nodrag nowheel" role="dialog" aria-label={`Choose for ${port.label}`} ref={root}>
      <div className="options">
        {section('Assets', fits.filter((result) => result.status === 'kept'))}
        {section('Not kept yet: choosing one keeps it', fits.filter((result) => result.status === 'new'))}
        {!fits.some((result) => result.status !== 'trashed') && <div className="label">No {KIND_NAMES[port.kind]} results in this project yet</div>}
      </div>
      {own && (
        <>
          <button className="row" onClick={() => file.current?.click()}><Plus />Add a {own.called} from this Mac…</button>
          <input ref={file} type="file" accept={own.accept} hidden onChange={(event) => {
            const chosen = event.target.files?.[0]
            if (chosen) void addFile(node.id, chosen, port.id)
            close()
          }} />
        </>
      )}
    </div>
  )
}

/** An input of a Node with what reaches it, linked or put in directly. */
export function PortRow({ project, node, port, model }: { project: BoardOfRows; node: BoardNode; port: Port; model: Model | undefined }) {
  const fits = useView((state) => state.dragging?.kind === port.kind && !port.unsupported)
  const [choosing, setChoosing] = useState(false)
  const attached = node.attached?.[port.id] ?? []
  const media = port.kind !== 'text'
  // What an unsupported Port holds is not sent, but has to be visible to be removed.
  const inside = port.unsupported
    ? project.results.filter((result) => attached.includes(result.id))
    : ((media && model && linkedAssets(project, node, model)[port.id]) || [])
  const waiting = media
    ? project.links
        .filter((link) => link.to === node.id && link.port === port.id && !assetsOf(project, link.from).length)
        .flatMap((link) => project.nodes.find((each) => each.id === link.from)?.name ?? [])
    : []
  const sourceName = (result: Result) => project.nodes.find((each) => each.id === result.nodeId)?.name ?? result.name
  return (
    <div
      className={`port kind-${port.kind} ${port.unsupported ? 'unsupported' : ''} ${fits ? 'fits' : ''}`}
      data-port={media ? port.id : undefined}
    >
      <Handle type="target" position={Position.Left} id={port.id} />
      <span className="name">{port.label}</span>
      {inside.map((result) =>
        attached.includes(result.id) ? (
          <button
            key={result.id}
            className="thumb small removable nodrag"
            title={`Remove ${result.name} from ${port.label}`}
            onClick={() => void detach(node.id, port.id, result.id)}
          >
            <Thumb result={result} /><X />
          </button>
        ) : (
          <span key={result.id} className="thumb small" title={`Linked from ${sourceName(result)}`}><Thumb result={result} /></span>
        ),
      )}
      {media && !port.unsupported && (
        <button className="icon small nodrag" title={`Choose for ${port.label}`} aria-expanded={choosing} onClick={() => setChoosing(true)}><Plus /></button>
      )}
      {waiting.length > 0 && !port.unsupported && <div className="waits">Keep a result in {waiting.join(', ')}</div>}
      {choosing && <AssetPicker node={node} port={port} close={() => setChoosing(false)} />}
    </div>
  )
}
