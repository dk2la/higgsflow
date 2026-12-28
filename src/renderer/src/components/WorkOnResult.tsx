import { X } from 'lucide-react'
import { Fragment, useEffect, useState, type ReactNode } from 'react'
import type { Rows } from '../../../shared/changes'
import type { Price } from '../../../shared/credits'
import { goingOnFor, hindranceOf, modelsFor, TIMES, type Offer, type ResultAction, type Times } from '../../../shared/resultRuns'
import { heldUp, isGivenUp, unfinishedActions, unsettled, actionsOnResults } from '../../../shared/runs'
import { act } from '../actions/act'
import { useModels, useProject } from '../copy'
import { useMissingFiles } from '../files'
import { checkHiggsfield, useHiggsfield } from '../higgsfield'
import { useView } from '../view'
import { Thumb } from './Media'
import { close, Modal } from './Modal'
import { AboutPrice, amountOf } from './Price'
import { Unsettled } from './UnclearJobs'

type Result = Rows['results']
type Job = Rows['jobs']

/** Whether something can be made of it by itself. */
export const canBeWorkedOn = ({ kind, status }: Pick<Result, 'kind' | 'status'>): boolean => status !== 'trashed' && modelsFor('upscale_result', kind).length > 0

/** Lets the user upscale a Result or remove its background. */
export const workOn = ({ id }: Pick<Result, 'id'>): void => useView.setState({ dialog: { type: 'work', resultId: id } })

/** What a place says that waits for a Result. */
const STAGES: Partial<Record<Job['state'], string>> = {
  waiting: 'Waits for its turn', uploading: 'Uploading files…', sending: 'Being sent…', accepted: 'Being generated…',
}
const GOES_ON: Record<ResultAction, string> = { upscale_result: 'Being upscaled…', remove_background: 'Its background is being removed…' }
export const stageOf = ({ state }: Job, action?: ResultAction): string | undefined => (action && state === 'accepted' ? GOES_ON[action] : STAGES[state])

/** What is said on the card of a Result while something is made of it, and when nothing came of that. */
const ON_CARD: Record<ResultAction, string> = { upscale_result: 'Upscaling…', remove_background: 'Removing background…' }

/** What is made of a Result at the moment, and what is to be said about what was. */
function useWork({ id }: Result) {
  const { runs, jobs, results } = useProject()
  const ofResult = runs.filter((run) => run.resultId === id)
  return {
    works: actionsOnResults(ofResult, jobs, () => true),
    held: heldUp(ofResult, jobs),
    // The Runs of its Node decide, too, what is still worth saying.
    ended: ofResult.length ? unfinishedActions(runs, jobs, results).filter(({ run }) => run.resultId === id) : [],
    unclear: unsettled(ofResult, jobs),
    ofResult,
  }
}

/** For the card of a Result: which one it is that is worked on, and that something is to be read about it. */
export function WorkMark({ result }: { result: Result }) {
  const { works, ended, unclear } = useWork(result)
  const wrong = [...unclear, ...ended].map(({ says }) => says).join(' ')
  return (
    <>
      {works.map(({ job, action }) => <span key={job.id} className="pill" title={stageOf(job, action)}>{ON_CARD[action]}</span>)}
      {wrong && <span className="pill wrong" title={wrong}>{unclear.length ? 'Not known' : 'Did not work'}</span>}
    </>
  )
}

/** Lets the user have files fetched again that were given up. */
export function FetchAgain({ run }: { run: Rows['runs'] }) {
  const { length } = useProject().jobs.filter((job) => job.runId === run.id && isGivenUp(job))
  return length > 0 && <button className="secondary" onClick={() => void act('fetch_again', { id: run.id })}>Fetch {length === 1 ? 'it' : 'them'} again</button>
}

/** The same in the large view, in full. An Asset may have no Node that says it. */
export function AboutWork({ result }: { result: Result }) {
  const { works, held, ended, ofResult } = useWork(result)
  return (
    <>
      {works.map(({ job, action }) => <p key={job.id} className="hint">{GOES_ON[action]}{job.state !== 'accepted' && ` ${stageOf(job)}`}</p>)}
      {held && <p className="note">{held}</p>}
      {ended.map(({ run, says }) => <Fragment key={run.id}><p className="note">{says}</p><FetchAgain run={run} /></Fragment>)}
      <Unsettled runs={ofResult} />
    </>
  )
}

const NOT_READ: Offer = { models: [], modelId: null, sizes: [], price: { unknown: 'The credits could not be read. Try again.' } }

/** What can be done with a Result now, and what it takes, which is `null` while that is asked for. What can be chosen stays meanwhile. */
function useOffer(resultId: string, action: ResultAction, { times, modelId, isHindered }: { times: Times; modelId: string | undefined; isHindered: boolean }) {
  const [said, setSaid] = useState<{ of: string; offer: Offer } | null>(null)
  const [again, setAgain] = useState(0)
  const { runs } = useProject()
  // Either may make something possible that was not.
  const higgsfield = useHiggsfield(({ state }) => state)
  const models = useModels()
  const goingOn = goingOnFor(runs, resultId, action)?.id
  const of = JSON.stringify([times, modelId])
  useEffect(() => {
    if (isHindered) return
    let isOver = false
    const asked = { resultId, action, times, ...(modelId !== undefined && { modelId }) }
    void window.higgsflow.offer(asked).catch(() => NOT_READ).then((offer) => {
      if (isOver) return
      setSaid({ of, offer })
      if ('problem' in offer.price && useHiggsfield.getState().state?.problem === null) void checkHiggsfield()
    })
    return () => { isOver = true }
  }, [resultId, action, times, modelId, isHindered, of, higgsfield, models, goingOn, again])
  const price: Price | null = said?.of === of ? said.offer.price : null
  return { offer: said?.offer, price, askAgain: () => setAgain((count) => count + 1) }
}

const TITLES: Record<ResultAction, string> = { upscale_result: 'Upscale', remove_background: 'Remove background' }

/** One thing to do with a Result: with which Model, what it takes, and why it cannot be done. */
function Work({ result, action }: { result: Result; action: ResultAction }) {
  const { runs } = useProject()
  const missing = useMissingFiles(result.id)
  const [times, setTimes] = useState<Times>(TIMES[0])
  const [chosen, setChosen] = useState<string>()
  const [isStarting, setIsStarting] = useState(false)
  const hindrance = hindranceOf(action, result, runs, missing ?? [])
  const { offer, price, askAgain } = useOffer(result.id, action, { times, modelId: chosen, isHindered: hindrance !== null })
  const modelId = offer?.modelId ?? undefined
  const start = async (credits: number) => {
    setIsStarting(true)
    const same = { id: result.id, model: modelId, credits }
    const isStarted = await (action === 'upscale_result' ? act(action, { ...same, times }) : act(action, same))
    if (isStarted) return close()
    setIsStarting(false)
    // It may take something else now.
    askAgain()
  }
  const tooLarge = (offer?.sizes ?? []).flatMap(({ why }) => why ?? [])
  const section = (inside: ReactNode) => <section className="work-on" aria-label={TITLES[action]}><h2>{TITLES[action]}</h2>{inside}</section>
  if (hindrance) return section(<p className="hint">{hindrance}</p>)
  return section(
    <>
      <div className="line">
        {action === 'upscale_result' && (
          <div className="tabs" role="group" aria-label="Size">
            {TIMES.map((each) => {
              const size = offer?.sizes.find((one) => one.times === each)
              return (
                <button key={each} aria-pressed={times === each} disabled={size?.makes === null} title={size?.why ?? undefined} onClick={() => setTimes(each)}>
                  {each}×{size?.makes && <span className="count">{size.makes}</span>}
                </button>
              )
            })}
          </div>
        )}
        {offer && offer.models.length > 1 && (
          <select className="field" aria-label="Model" value={modelId} onChange={(event) => setChosen(event.target.value)}>
            {offer.models.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
          </select>
        )}
        {offer?.models.length === 1 && <span className="hint">{offer.models[0]!.name}</span>}
        <button
          className="primary" disabled={isStarting || !price || 'unknown' in price}
          onClick={() => { if (price && 'credits' in price) void start(price.credits) }}
        >
          {TITLES[action]} · {amountOf(price)}
        </button>
      </div>
      {[...new Set(tooLarge)].map((why) => <p key={why} className="hint">{why}</p>)}
      <AboutPrice price={price} said={tooLarge} begins="" />
    </>,
  )
}

/** Upscales a picture or video, or removes its background, without a Node for it. */
export function WorkOnResult({ resultId }: { resultId: string }) {
  const result = useProject().results.find(({ id }) => id === resultId)
  if (!result) return null
  return (
    <Modal label="Upscale or remove background">
      <header>
        <span className="line"><span className="thumb small"><Thumb result={result} /></span>{result.name}</span>
        <button className="icon" title="Close" autoFocus onClick={close}><X /></button>
      </header>
      <Work result={result} action="upscale_result" />
      <Work result={result} action="remove_background" />
      <p className="hint">The original stays as it is. What is made appears beside it as a new result.</p>
    </Modal>
  )
}
