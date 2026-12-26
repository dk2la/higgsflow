import { Handle, Position, useUpdateNodeInternals, type NodeProps } from '@xyflow/react'
import { ChevronRight, ImagePlus } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type DragEvent } from 'react'
import { fullText, isOutdated, label, passedDown, runParams, settingParams, unsupportedLinks } from '../../../shared/board'
import { inputPorts } from '../../../shared/ports'
import type { BoardNode, Model, Param } from '../../../shared/types'
import { fakeCredits } from '../../../shared/fake'
import { addPicture, attach, changeSetting, generate, portFor, updateNode, useProject, useStore } from '../store'
import { KIND_LABEL } from './kinds'
import { ModelPicker } from './ModelPicker'
import { PortRow } from './PortRow'
import { ResultCard } from './ResultCard'

/** Shown on the Node itself, in this order; the rest waits under "More settings". */
const MAIN_SETTINGS = ['aspect_ratio', 'duration', 'resolution']
const VARIANTS = [1, 2, 3, 4]

function SettingField({ node, param, value }: { node: BoardNode; param: Param; value: unknown }) {
  const change = (next: string | number | boolean) => changeSetting(node.id, param.name, next)
  if (param.enum) {
    return (
      <select className="field" value={String(value ?? '')} onChange={(event) => {
        const chosen = param.enum!.find((option) => String(option) === event.target.value)
        if (chosen !== undefined) change(chosen)
      }}>
        {(value === null || value === undefined) && <option value="">Not set</option>}
        {param.enum.map((option) => <option key={option} value={String(option)}>{option}</option>)}
      </select>
    )
  }
  if (param.type.startsWith('boolean')) {
    return (
      <select className="field" value={String(value ?? false)} onChange={(event) => change(event.target.value === 'true')}>
        <option value="true">On</option>
        <option value="false">Off</option>
      </select>
    )
  }
  const numeric = /^(integer|number)/.test(param.type)
  return (
    <input
      className="field"
      type={numeric ? 'number' : 'text'}
      value={String(value ?? '')}
      onChange={(event) => change(numeric && event.target.value !== '' ? Number(event.target.value) : event.target.value)}
    />
  )
}

function Generator({ node, model }: { node: BoardNode; model: Model }) {
  const project = useProject()
  const running = useStore((state) => state.running[node.id] ?? 0)
  const reported = useStore((state) => state.errors[node.id])
  const [more, setMore] = useState(false)
  const picture = useRef<HTMLInputElement>(null)
  const params = useMemo(() => runParams(project, node, model), [project, node, model])
  const outdated = useMemo(() => isOutdated(project, node, model), [project, node, model])
  const errors = reported?.length ? reported : unsupportedLinks(project, node, model)
  const settings = settingParams(model)
  const main = MAIN_SETTINGS.flatMap((name) => settings.find((param) => param.name === name) ?? [])
  const rest = settings.filter((param) => !main.includes(param))
  const results = project.results.filter((result) => result.nodeId === node.id && result.status !== 'trashed')
  const next = results.findLast((result) => result.status === 'new')
  const credits = fakeCredits(model.kind, params) * node.variants
  const field = (param: Param) => (
    <label key={param.name}>
      {label(param.name)}
      <SettingField node={node} param={param} value={params[param.name]} />
    </label>
  )
  return (
    <>
      <div className="settings">
        {main.map(field)}
        <label>
          variants
          <select className="field" value={node.variants} onChange={(event) => updateNode(node.id, { variants: Number(event.target.value) })}>
            {VARIANTS.map((count) => <option key={count}>{count}</option>)}
          </select>
        </label>
        {more && rest.map(field)}
      </div>
      {rest.length > 0 && (
        <button className="more" aria-expanded={more} onClick={() => setMore(!more)}>
          <ChevronRight style={{ rotate: more ? '90deg' : undefined }} />
          {more ? 'Fewer settings' : 'More settings'}
        </button>
      )}
      {errors.length > 0 && <ul className="problems" role="alert">{errors.map((error) => <li key={error}>{error}</li>)}</ul>}
      {outdated && !running && <div className="note">Outdated: something it was made from has changed.</div>}
      <div className="actions">
        <button className="primary" title="⌘ Enter" disabled={running > 0} onClick={() => generate(node)}>
          {running ? 'Generating…' : `Generate · ${credits} ${credits === 1 ? 'credit' : 'credits'}`}
        </button>
        {node.kind === 'image' && (
          <>
            <button className="secondary" title="Use my own picture" onClick={() => picture.current?.click()}><ImagePlus /></button>
            <input ref={picture} type="file" accept="image/*" hidden onChange={(event) => {
              const file = event.target.files?.[0]
              if (file) void addPicture(node.id, file)
              event.target.value = ''
            }} />
          </>
        )}
      </div>
      {(results.length > 0 || running > 0) && (
        <div className={`results ${results.length + running === 1 ? 'single' : ''}`}>
          {Array.from({ length: running }, (_, index) => <div key={index} className="waiting" />)}
          {results.toReversed().map((result) => <ResultCard key={result.id} result={result} next={result === next} />)}
        </div>
      )}
    </>
  )
}

/** The texts linked to a Node, each with where it comes from, and on request exactly what is sent. */
function PassedDown({ node }: { node: BoardNode }) {
  const project = useProject()
  const [full, setFull] = useState(false)
  const texts = passedDown(project, node)
  if (!texts.length) return null
  return (
    <div className="passed">
      {!full && texts.map(({ from, text }) => (
        <div key={from.id} title={text}><b>From {from.name}</b><span>{text}</span></div>
      ))}
      {full && <pre className="nowheel nodrag">{fullText(project, node)}</pre>}
      <button className="more" aria-expanded={full} onClick={() => setFull(!full)}>{full ? 'Show the parts' : 'Show the full prompt'}</button>
    </div>
  )
}

/** The picture file or Result being dragged over a Node, and the Port it would go into. */
function dropTarget(id: string, event: DragEvent) {
  const { dragging } = useStore.getState()
  const kind = dragging?.kind ?? (event.dataTransfer.types.includes('Files') ? 'image' : undefined)
  const aimedAt = (event.target as Element).closest<HTMLElement>('[data-port]')?.dataset.port
  return { dragging, port: kind && portFor(id, kind, aimedAt) }
}

export function NodeCard({ id }: NodeProps) {
  const project = useProject()
  const node = project.nodes.find((each) => each.id === id)
  const model = useStore((state) => (node?.modelId ? state.details[node.modelId] : undefined))
  const failed = useStore((state) => Boolean(state.errors[id]?.length))
  const dragging = useStore((state) => state.dragging)
  const refreshHandles = useUpdateNodeInternals()
  const ports = node ? inputPorts(node, model, project.links) : []
  const portIds = ports.map((port) => port.id).join()
  useEffect(() => refreshHandles(id), [id, portIds, refreshHandles])
  if (!node) return null

  const accepts = dragging !== null && portFor(id, dragging.kind) !== undefined
  const takesText = ports.some((port) => port.kind === 'text' && !port.unsupported)
  return (
    <div
      className={`node kind-${node.kind} ${failed || ports.some((port) => port.unsupported) ? 'failed' : ''} ${accepts ? 'accepts' : ''}`}
      onDragOver={(event) => {
        if (dropTarget(id, event).port) event.preventDefault()
      }}
      onDrop={(event) => {
        const { dragging: result, port } = dropTarget(id, event)
        const file = event.dataTransfer.files[0]
        event.preventDefault()
        if (port && result) attach(id, result, port.id)
        else if (port && file) void addPicture(id, file, port.id)
      }}
    >
      <header>
        <span className="dot" />
        <input className="bare nodrag" aria-label="Node name" value={node.name} onChange={(event) => updateNode(id, { name: event.target.value })} />
        <span className="output">{KIND_LABEL[node.kind].toLowerCase()}</span>
        <Handle type="source" position={Position.Right} id="out" />
      </header>
      {ports.map((port) => <PortRow key={port.id} node={node} port={port} model={model} />)}
      <div className="body">
        {(node.kind === 'text' || takesText) && <PassedDown node={node} />}
        {(node.kind === 'text' || takesText) && (
          <textarea
            className="field nodrag nowheel"
            aria-label={node.kind === 'text' ? 'Text' : 'Prompt'}
            placeholder={node.kind === 'text' ? 'Scenario, style, notes…' : passedDown(project, node).length ? 'Added after the linked text…' : 'Describe what you want…'}
            value={node.text}
            onChange={(event) => updateNode(id, { text: event.target.value })}
          />
        )}
        {node.kind !== 'text' && <ModelPicker node={node} />}
        {node.kind !== 'text' && (model ? <Generator node={node} model={model} /> : <div className="note">Reading this model’s settings…</div>)}
      </div>
    </div>
  )
}
