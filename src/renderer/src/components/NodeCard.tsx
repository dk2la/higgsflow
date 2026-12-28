import { Handle, Position, useUpdateNodeInternals, type NodeProps } from '@xyflow/react'
import { ChevronRight, FileBox, FileMusic, FilePlay, ImagePlus } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type DragEvent, type ReactNode } from 'react'
import { fullText, isOutdated, misfits, passedDown, plannedMode, practiceInPorts, runParams } from '../../../shared/board'
import { missingSettings, modeOfPorts, neededSettings } from '../../../shared/combinations'
import { inCreditsLeft, inCreditsOrFree, type Price } from '../../../shared/credits'
import { notYet } from '../../../shared/notYet'
import { hasOwnVoices, isOwnVoice, label, settingParams, takesVoice } from '../../../shared/params'
import { inputPorts } from '../../../shared/ports'
import { generatingSince, heldUp, unfinished } from '../../../shared/runs'
import type { Rows } from '../../../shared/changes'
import type { BoardNode, Kind, Model, Param } from '../../../shared/types'
import { missingVoiceOf } from '../../../shared/voices'
import { generate, waitingFor } from '../actions/generate'
import { attach, portFor } from '../actions/links'
import { changeSetting, changeVariants } from '../actions/nodes'
import { addFile } from '../actions/results'
import { useModel, useProject, useVoices } from '../copy'
import { usePayingWorkspace } from '../higgsfield'
import { kindOf, OWN_FILES } from '../ownFiles'
import { pricedOf, usePrice } from '../prices'
import { everyMinuteOf, howLong } from '../time'
import { useView } from '../view'
import { AgentMark } from './AgentMark'
import { KIND_LABEL } from './kinds'
import { ModelPicker } from './ModelPicker'
import { PortRow } from './PortRow'
import { ResultCard } from './ResultCard'
import { NodeName, NodeText, TypedSetting } from './TextFields'
import { Unsettled } from './UnclearJobs'
import { VoiceField } from './VoicePicker'

/** Shown on the Node itself, in this order, and after them what its Model needs. The rest waits under "More settings". */
const MAIN_SETTINGS = ['aspect_ratio', 'duration', 'resolution']
const VARIANTS = [1, 2, 3, 4]
const OWN_FILE_ICON: Partial<Record<Kind, ReactNode>> = { image: <ImagePlus />, video: <FilePlay />, audio: <FileMusic />, '3d': <FileBox /> }

/** With `follows`, the value fits what is in the Ports until the user chooses one, and can do so again. */
function SettingField({ node, param, value, follows }: { node: BoardNode; param: Param; value: unknown; follows: boolean }) {
  const change = (next: string | number | boolean | null) => void changeSetting(node.id, param.name, next)
  const isUnset = value === null || value === undefined
  if (param.enum) {
    const automatic = follows && node.settings[param.name] === undefined
    return (
      <select className="field" value={automatic ? '' : String(value ?? '')} onChange={(event) => {
        const chosen = param.enum!.find((option) => String(option) === event.target.value)
        if (chosen !== undefined) change(chosen)
        else if (follows) change(null)
      }}>
        {follows && <option value="">{automatic ? `Automatic: ${String(value)}` : 'Automatic'}</option>}
        {isUnset && !follows && <option value="">Not set</option>}
        {param.enum.map((option) => <option key={option} value={String(option)}>{option}</option>)}
      </select>
    )
  }
  if (param.type.startsWith('boolean')) {
    return (
      <select className="field" value={String(value ?? '')} onChange={(event) => { if (event.target.value) change(event.target.value === 'true') }}>
        {isUnset && <option value="">Not set</option>}
        <option value="true">On</option>
        <option value="false">Off</option>
      </select>
    )
  }
  return <TypedSetting node={node} param={param} value={value} />
}

/** Why the last Action on the Node was not done, or what keeps it from generating. */
const Problems = ({ reasons }: { reasons: string[] | undefined }) =>
  reasons?.length ? <ul className="problems" role="alert">{reasons.map((reason) => <li key={reason}>{reason}</li>)}</ul> : null

/** What the button says that generating takes. */
function amountOf(price: Price | null): string {
  if (!price) return '… credits'
  if ('unknown' in price) return '? credits'
  return inCreditsOrFree(price.credits)
}

/** How long a Run has been going on. Only these words are drawn anew, once a minute, and nothing else on the Board. */
function GoingOn({ since }: { since: number }) {
  const eachMinute = useMemo(() => everyMinuteOf(since, document), [since])
  return useSyncExternalStore(eachMinute, () => howLong(Date.now() - since))
}

/** What a place says that waits for a Result. */
const STAGES: Partial<Record<Rows['jobs']['state'], string>> = {
  waiting: 'Waits for its turn', uploading: 'Uploading files…', sending: 'Being sent…', accepted: 'Being generated…',
}

/** Why the button cannot say what generating takes, or that it takes more than there is. `said` is what the Node says anyway. */
function AboutPrice({ price, said }: { price: Price | null; said: string[] }) {
  const left = usePayingWorkspace()?.credits ?? null
  if (!price) return null
  if ('credits' in price) {
    return left !== null && price.credits > left ? <div className="note">Not enough credits: you have {inCreditsLeft(left)} left.</div> : null
  }
  if (said.some((reason) => price.unknown.includes(reason))) return null
  const why = `Credits not known: ${price.unknown}`
  if (!price.problem) return <div className="hint">{why}</div>
  return <button className="hint" title="Put this right" onClick={() => useView.setState({ dialog: { type: 'higgsfield' } })}>{why}</button>
}

/** `wrong` is what the Model does not take, whether or not Generate was pressed. */
function Generator({ node, model, wrong }: { node: BoardNode; model: Model; wrong: string[] }) {
  const project = useProject()
  const waiting = waitingFor(project, node.id) ?? []
  const since = generatingSince(project.runs, node.id)
  const running = since !== null
  const held = heldUp(project.runs, project.jobs, node.id)
  const ended = unfinished(project.runs, project.jobs, project.results, node.id)
  const reported = useView((view) => view.problems[node.id])
  const [more, setMore] = useState(false)
  const ownFile = useRef<HTMLInputElement>(null)
  const own = OWN_FILES[node.kind]
  const params = useMemo(() => runParams(project, node, model), [project, node, model])
  const outdated = useMemo(() => isOutdated(project, node, model), [project, node, model])
  const priced = useMemo(() => pricedOf(project, node, model), [project, node, model])
  const price = usePrice(node.id, priced)
  // Why Generate was refused was about what was there then. A linked text can change without anything happening on this Node.
  const reportedFor = useRef(priced)
  useEffect(() => {
    if (reportedFor.current !== priced) useView.setState(({ problems }) => (problems[node.id]?.length ? { problems: { ...problems, [node.id]: [] } } : {}))
    reportedFor.current = priced
  }, [node.id, priced])
  const errors = reported?.length ? reported : wrong
  // A voice has a field of its own, wherever its list comes from.
  const settings = settingParams(model).filter((param) => !isOwnVoice(param))
  const usual = MAIN_SETTINGS.flatMap((name) => settings.find((param) => param.name === name) ?? [])
  const main = [...new Set([...usual, ...neededSettings(model).filter((param) => !isOwnVoice(param))])]
  const rest = settings.filter((param) => !main.includes(param))
  const results = project.results.filter((result) => result.nodeId === node.id && result.status !== 'trashed')
  const following = modeOfPorts(model)
  const toSet = missingSettings(model, params, node.voice)
  const practice = useMemo(() => practiceInPorts(project, node, model), [project, node, model])
  const later = notYet(model.kind)
  const next = results.findLast((result) => result.status === 'new')
  const field = (param: Param) => (
    <label key={param.name}>
      {label(param.name)}
      <SettingField node={node} param={param} value={param === following ? plannedMode(project, node, model) : params[param.name]} follows={param === following} />
    </label>
  )
  return (
    <>
      <div className="settings">
        <VoiceField node={node} model={model} />
        {main.map(field)}
        <label>
          variants
          <select className="field" value={node.variants} onChange={(event) => void changeVariants(node.id, Number(event.target.value))}>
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
      <Problems reasons={errors} />
      {toSet && !errors.includes(toSet) && <div className="note">{toSet}</div>}
      {practice.map((each) => !errors.includes(each) && <div key={each} className="hint">{each}</div>)}
      {later && !errors.includes(later) && <div className="hint">{later}</div>}
      <Unsettled nodeId={node.id} />
      {held && <div className="note">{held}</div>}
      {ended && <div className="note">{ended}</div>}
      {outdated && !running && <div className="note">Outdated: something it was made from has changed.</div>}
      {!running && !reported?.length && <AboutPrice price={price} said={toSet ? [...errors, toSet] : errors} />}
      <div className="actions">
        <button className="primary" title="⌘ Enter" disabled={running} onClick={() => void generate(node.id)}>
          {running ? <>Generating… · <GoingOn since={since} /></> : `Generate · ${amountOf(price)}`}
        </button>
        {own && (
          <>
            <button className="secondary" title={`Use my own ${own.called}`} onClick={() => ownFile.current?.click()}>
              {OWN_FILE_ICON[node.kind]}
            </button>
            <input ref={ownFile} type="file" accept={own.accept} hidden onChange={(event) => {
              const file = event.target.files?.[0]
              if (file) void addFile(node.id, file)
              event.target.value = ''
            }} />
          </>
        )}
      </div>
      {results.length + waiting.length > 0 && (
        <div className={`results ${results.length + waiting.length === 1 ? 'single' : ''}`}>
          {waiting.map((job) => <div key={job.id} className={`waiting ${job.state === 'waiting' ? 'waiting-turn' : ''}`}>{STAGES[job.state]}</div>)}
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

/** The file or Result being dragged over a Node, and the Port it would go into. */
function dropTarget(id: string, event: DragEvent) {
  const { dragging } = useView.getState()
  const [item] = event.dataTransfer.items
  const kind = dragging?.kind ?? (item?.kind === 'file' ? kindOf(item) : undefined)
  const aimedAt = (event.target as Element).closest<HTMLElement>('[data-port]')?.dataset.port
  return { dragging, port: kind && portFor(id, kind, aimedAt) }
}

export function NodeCard({ id }: NodeProps) {
  const project = useProject()
  const node = project.nodes.find((each) => each.id === id)
  const model = useModel(node?.modelId)
  const problems = useView((view) => view.problems[id])
  const dragging = useView((state) => state.dragging)
  const refreshHandles = useUpdateNodeInternals()
  const ports = node ? inputPorts(node, model, project.links) : []
  const portIds = ports.map((port) => port.id).join()
  const voices = useVoices()
  const wrong = useMemo(() => (node && model ? [...misfits(project, node, model), missingVoiceOf(node, model, voices)].filter((each) => each !== null) : []), [project, node, model, voices])
  useEffect(() => refreshHandles(id), [id, portIds, refreshHandles])
  if (!node) return null

  const accepts = dragging !== null && portFor(id, dragging.kind) !== undefined
  const takesText = ports.some((port) => port.kind === 'text' && !port.unsupported)
  const speaks = model?.kind === 'audio' && (takesVoice(model) === 'needed' || hasOwnVoices(model))
  return (
    <div
      className={`node kind-${node.kind} ${problems?.length || wrong.length ? 'failed' : ''} ${accepts ? 'accepts' : ''}`}
      onDragOver={(event) => {
        if (dropTarget(id, event).port) event.preventDefault()
      }}
      onDrop={(event) => {
        const { dragging: result, port } = dropTarget(id, event)
        const file = event.dataTransfer.files[0]
        event.preventDefault()
        if (port && result) void attach(id, result.id, port.id)
        else if (port && file) void addFile(id, file, port.id)
      }}
    >
      <AgentMark nodeId={id} />
      <header>
        <span className="dot" />
        <NodeName node={node} />
        <span className="output">{KIND_LABEL[node.kind].toLowerCase()}</span>
        <Handle type="source" position={Position.Right} id="out" />
      </header>
      {ports.map((port) => <PortRow key={port.id} node={node} port={port} model={model} />)}
      <div className="body">
        {(node.kind === 'text' || takesText) && <PassedDown node={node} />}
        {(node.kind === 'text' || takesText) && (
          <NodeText
            node={node}
            placeholder={node.kind === 'text' ? 'Scenario, style, notes…'
              : passedDown(project, node).length ? 'Added after the linked text…'
                // Such a Model says a description aloud, word for word.
                : speaks ? 'What the voice says…' : 'Describe what you want…'}
          />
        )}
        {node.kind !== 'text' && <ModelPicker node={node} />}
        {!model && <Problems reasons={problems} />}
        {node.kind !== 'text' && (model ? <Generator node={node} model={model} wrong={wrong} /> : <><div className="note">Reading this model’s settings…</div><Unsettled nodeId={id} /></>)}
      </div>
    </div>
  )
}
