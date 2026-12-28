import { spawn } from 'node:child_process'
import { constants, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { isDeepStrictEqual } from 'node:util'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { build } from 'vite'
import { beforeAll, expect, it } from 'vitest'
import { CannotOpen, openCore, restoreBackup } from '../../src/core'
import { applyChange, type Change, type Rows, type Snapshot } from '../../src/shared/changes'
import type { ActivityEntry } from '../../src/core/activity'
import type { Report } from './worker'

/**
 * Kills processes that run Actions, and checks after each kill that the database opens by itself with every confirmed
 * change and no half ones, that Runs that were going are interrupted, and that a Job that was being sent is unclear. It kills
 * only processes it started.
 */
type Phase = 'creation' | 'opening' | 'writing'
type Opened = Extract<Report, { kind: 'opened' }>

/** Each data folder is killed this often in each phase, while the next kill comes on top of what the last one left. */
const PER_FOLDER = { creation: 2, opening: 4, writing: 4 }
const FOLDERS = Number(process.env.HIGGSFLOW_CRASH_FOLDERS ?? 4)
const LONGEST_WRITING = 150
const MOST_EXTRA = 20
/** A database that takes longer to open counts as one that does not open. */
const PATIENCE = 60_000

const root = join(import.meta.dirname, '../..')
// Inside the repository, so that it finds PGlite in node_modules.
const outDir = join(root, 'out/crash-test')

beforeAll(async () => {
  await build({
    root, configFile: false, logLevel: 'error',
    build: { ssr: 'test/crash/worker.ts', outDir, rollupOptions: { output: { entryFileNames: 'worker.mjs' } } },
  })
}, 60_000)

/** How long opening takes on this computer under its present load: the middle one of the last few times, in ms. */
class Pace {
  private readonly times: number[] = []
  add(time: number) {
    this.times.push(time)
    if (this.times.length > 5) this.times.shift()
  }
  get usual() {
    return [...this.times].sort((a, b) => a - b)[Math.floor(this.times.length / 2)]!
  }
}
const pace = { creation: new Pace(), opening: new Pace() }

const hasDatabase = (folder: string) => existsSync(join(folder, 'database'))

/** A kill can cut the last line short. What was not reported completely was not confirmed, so it is left out. */
async function* completeLines(output: AsyncIterable<string>) {
  let rest = ''
  for await (const chunk of output) {
    const lines = (rest + chunk).split('\n')
    rest = lines.pop()!
    yield* lines
  }
}

/**
 * Starts a process on the folder and kills it: `after` ms from when it began to open, or from when it was open.
 * Gives what the process reported before it died.
 */
async function killed(folder: string, from: 'opening' | 'opened', after: number) {
  const kind = hasDatabase(folder) ? 'opening' : 'creation'
  const child = spawn(process.execPath, [join(outDir, 'worker.mjs'), folder], { stdio: ['pipe', 'pipe', 'inherit'] })
  const kill = () => child.kill('SIGKILL')
  const tooLong = setTimeout(kill, PATIENCE)
  let timer: NodeJS.Timeout | undefined
  let began = 0
  let opened: Opened | undefined
  const changes: Change[] = []
  const failures: string[] = []
  for await (const line of completeLines(child.stdout.setEncoding('utf8'))) {
    const message = JSON.parse(line) as Report
    if (message.kind === 'opening') began = performance.now()
    if (message.kind === 'opened') {
      opened = message
      pace[kind].add(performance.now() - began)
    }
    if (message.kind === 'changed') changes.push(message.change)
    if (message.kind === 'failed') failures.push(message.reason)
    if (message.kind === from) timer = setTimeout(kill, after)
  }
  clearTimeout(timer)
  clearTimeout(tooLong)
  expect(failures, `in ${folder}`).toEqual([])
  return { opened, changes }
}

/** What opening makes of Runs that were going, and of Jobs that were being sent. */
function opened(left: Snapshot): Snapshot {
  const runs = left.rows.runs.map((run) => (run.state === 'running' ? { ...run, state: 'interrupted' as const } : run))
  const jobs = left.rows.jobs.map((job) => (job.state === 'sending' ? { ...job, state: 'unclear' as const } : job))
  return { ...left, rows: { ...left.rows, runs, jobs } }
}

/** What a folder must hold after a kill. `null` until its first start was confirmed. */
type Expected = Snapshot | null

/**
 * A change writes its rows and its part of the Activity together, also when it joins an entry, undoes or redoes one. So
 * going back through everything that is done has to find each row as the entry left it, and has to end at the first start.
 * Only the status of a Result and how far a Run and its Jobs are do not follow this order: undo moves Results to the Trash that
 * arrived after the change it takes back, opening ends Runs that were going, and sending a Job makes no entry.
 */
function checkActivity(snapshot: Snapshot, activity: ActivityEntry[], folder: string): void {
  expect(activity.length, `Activity entries in ${folder}`).toBeLessThanOrEqual(snapshot.revision)
  const rows = new Map<string, unknown>(Object.entries(snapshot.rows).flatMap(([table, all]) => all.map((row) => [`${table} ${row.id}`, row] as const)))
  const inOrder = (table: string, row: unknown) =>
    row && table === 'results' ? { ...row, status: null }
    : row && table === 'runs' ? { ...row, state: null }
    : row && table === 'jobs' ? { ...row, state: null, sentAt: null, higgsfieldId: null }
    : row
  for (const { id, summary, changes, state } of activity) {
    for (const change of state === 'done' ? changes : []) {
      const key = `${change.table} ${change.id}`
      if (['results', 'runs', 'jobs'].includes(change.table) && change.before && change.after) continue
      expect(inOrder(change.table, rows.get(key) ?? null), `${key} after entry ${id}, "${summary.slice(0, 60)}", in ${folder}`).toEqual(inOrder(change.table, change.after))
      if (change.before) rows.set(key, change.before)
      else rows.delete(key)
    }
  }
  const left = (table: string) => [...rows.keys()].filter((key) => key.startsWith(`${table} `)).length
  expect([left('projects'), left('nodes'), left('links'), left('modelGroups')], `the first start of ${folder}`).toEqual([1, 5, 5, 5])
  // What is undone can be redone in order: nothing that is done came after it.
  for (const projectId of new Set(activity.map((entry) => entry.projectId))) {
    const states = activity.filter((entry) => entry.projectId === projectId && entry.undoable && entry.state !== 'replaced').map(({ state }) => state)
    expect(states, `what can be undone and redone in ${folder}`).toEqual(states.toSorted((a, b) => (a === b ? 0 : a === 'undone' ? -1 : 1)))
  }
}

/** Whether the only difference is what one entry changed, by being done, joined, undone or redone. */
function isOneEntryMore(expected: Snapshot, found: Snapshot, activity: ActivityEntry[]): boolean {
  return activity.some(({ actor, changes, state, turns }) => {
    // Undo and redo leave Runs and Jobs alone.
    const written = changes.filter(({ table }) => !['runs', 'jobs'].includes(table) || !turns.length).map(({ table, id, before, after }) => ({ table, id, row: state === 'undone' ? before : after }) as Change['written'][number])
    const next = applyChange(expected, { revision: found.revision, actor, written, nodeIds: [] })!
    // `checkActivity` compares what can be undone.
    return isDeepStrictEqual({ ...opened(next), steps: null }, { ...found, steps: null })
  })
}

/** Whether the only difference is that one Job began to be sent, or was accepted. */
function isOneStepMore(expected: Snapshot, found: Snapshot): boolean {
  const steps = expected.rows.jobs.flatMap((job, index): Rows['jobs'][] => {
    const now = found.rows.jobs[index]!
    if (job.state === 'waiting' && now.sentAt !== null) return [{ ...job, state: 'sending', sentAt: now.sentAt }]
    if (job.state === 'sending' && now.higgsfieldId !== null) return [{ ...job, state: 'accepted', higgsfieldId: now.higgsfieldId }]
    return []
  })
  const [step] = steps
  if (steps.length !== 1 || !step) return false
  const next = applyChange(expected, { revision: found.revision, actor: null, written: [{ table: 'jobs', id: step.id, row: step }], nodeIds: [] })!
  return isDeepStrictEqual(opened(next), found)
}

/** Opens a copy of what a kill left, checks it, and gives what it holds. */
async function check(folder: string, expected: Expected, writing: boolean): Promise<Expected> {
  const copy = `${folder}-copy`
  cpSync(folder, copy, {
    recursive: true, mode: constants.COPYFILE_FICLONE,
    // Older backups play no part in opening, and copying them all would take longer than the rest of the test.
    filter: (path) => !path.startsWith(join(folder, 'backups')),
  })
  const { opened: report } = await killed(copy, 'opened', 0)
  expect(report, `${copy} was not opened within ${PATIENCE} ms`).toBeDefined()
  const { snapshot, activity, missing } = report!
  checkActivity(snapshot, activity, copy)
  // A kill can leave an unused file, but never a Result without one.
  expect(missing, `Results without a file in ${copy}`).toEqual([])
  if (expected) {
    // The kill may have come after a change was saved and before it was confirmed.
    const unconfirmed = writing && snapshot.revision === expected.revision + 1
    if (unconfirmed) expect(isOneEntryMore(expected, snapshot, activity) || isOneStepMore(expected, snapshot), `what ${copy} holds is one whole change more`).toBe(true)
    else expect(snapshot, `what ${copy} holds`).toEqual(opened(expected))
  } else {
    expect(snapshot.revision).toBe(0)
    expect(snapshot.rows.modelGroups).toHaveLength(5)
  }
  rmSync(copy, { recursive: true })
  return hasDatabase(folder) ? snapshot : null
}

/**
 * Damages the database after all the kills, some of which came while a backup was being made: the newest complete backup
 * must be the one that is offered, and it must open.
 */
async function checkBackups(folder: string): Promise<void> {
  const newest = readdirSync(join(folder, 'backups')).filter((name) => name !== 'unfinished').sort().at(-1)!
  rmSync(join(folder, 'database', 'global'), { recursive: true })
  const problem: unknown = await openCore(folder).then((core) => core.close(), (error: unknown) => error)
  expect(problem, `what is offered for ${folder}`).toBeInstanceOf(CannotOpen)
  const { backup } = problem as CannotOpen
  expect(backup && new Date(backup).toISOString().replaceAll(':', '-'), `the backup offered for ${folder}`).toBe(newest)
  await restoreBackup(folder, backup!)
  const core = await openCore(folder)
  expect((await core.snapshot()).rows.modelGroups.length).toBeGreaterThanOrEqual(5)
  await core.close()
}

it('keeps every confirmed change however the app is killed', async () => {
  const base = mkdtempSync(join(tmpdir(), 'higgsflow-crash-'))
  const landed = { creation: 0, opening: 0, writing: 0, 'before anything was written': 0 }
  let confirmed = 0
  let arrived = 0
  let interrupted = 0

  /** One kill, and the check after it. `moment` is from 0 to 1, or more to let the process live longer than usual. */
  async function round(folder: string, expected: Expected, phase: Phase, moment: number): Promise<Expected> {
    const { opened: report, changes } = phase === 'writing'
      ? await killed(folder, 'opened', moment * LONGEST_WRITING)
      : await killed(folder, 'opening', moment * pace[phase].usual)
    // Counted by where the kill landed, not by where it was aimed.
    landed[
      report ? 'writing'
      : hasDatabase(folder) ? 'opening'
      : readdirSync(folder).length > 0 ? 'creation'
      : 'before anything was written'
    ]++
    confirmed += changes.length
    if (report && expected) expect(report.snapshot, `what ${folder} holds`).toEqual(expected)
    // Undo writes Results too, so only those of a Run that were not there before count.
    const known = new Set((report?.snapshot ?? expected)?.rows.results.map(({ id }) => id))
    for (const { table, id, row } of changes.flatMap(({ written }) => written)) {
      if (table !== 'results' || !row?.runId || known.has(id)) continue
      known.add(id)
      arrived++
    }
    let now = report ? report.snapshot : expected
    for (const change of changes) now = applyChange(now!, change)
    const left = await check(folder, now, Boolean(report))
    interrupted += newlyInterrupted(now, left)
    return left
  }

  /** Spreads the kills aimed at a phase evenly over it, each at a random moment of its own part. */
  const aimed: Record<Phase, number> = { creation: 0, opening: 0, writing: 0 }
  const nextMoment = (phase: Phase) => {
    const all = FOLDERS * PER_FOLDER[phase]
    // A step that shares no factor with `all` visits every part once, in a mixed order.
    let step = Math.max(1, Math.round(all * 0.382))
    while (gcd(step, all) !== 1) step++
    return (((aimed[phase]++ * step) % all) + Math.random()) / all
  }

  // Not killed until open: tells how long creating and opening take here.
  const first = join(base, 'measure')
  mkdirSync(first)
  await killed(first, 'opened', 50)
  await killed(first, 'opened', 50)

  // One after another, because kills at the same time would slow down the computer and blur the measured times.
  for (let index = 0; index < FOLDERS; index++) {
    const folder = join(base, String(index))
    mkdirSync(folder)
    let expected: Expected = null
    for (let i = 0; i < PER_FOLDER.creation; i++) {
      if (!hasDatabase(folder)) expected = await round(folder, expected, 'creation', nextMoment('creation'))
    }
    for (let i = 0; i < PER_FOLDER.writing; i++) {
      expected = await round(folder, expected, 'writing', nextMoment('writing'))
      expected = await round(folder, expected, 'opening', nextMoment('opening'))
    }
    // On a slow computer no Result arrives before the kills: let the process live longer each time until one did.
    const last = index === FOLDERS - 1
    for (let i = 0; last && i < MOST_EXTRA && !(arrived && interrupted); i++) {
      expected = await round(folder, expected, 'writing', 2 + i)
    }
    await checkBackups(folder)
    rmSync(folder, { recursive: true })
  }

  console.log(
    `Kills by where they landed: ${Object.entries(landed).map(([where, count]) => `${where} ${count}`).join(', ')}.`,
    `Confirmed changes checked: ${confirmed}.`,
    `Results that arrived: ${arrived}. Runs interrupted: ${interrupted}.`,
    `Creating took about ${Math.round(pace.creation.usual)} ms, opening ${Math.round(pace.opening.usual)} ms.`,
  )
  expect(landed.creation, 'kills during the first creation').toBeGreaterThan(0)
  expect(landed.opening, 'kills during opening').toBeGreaterThan(0)
  expect(landed.writing, 'kills during writing').toBeGreaterThan(0)
  expect(arrived, 'Results that arrived').toBeGreaterThan(0)
  expect(interrupted, 'Runs interrupted by a kill').toBeGreaterThan(0)
  // Kept when something failed, so that the damaged folder can be looked at.
  rmSync(base, { recursive: true })
}, FOLDERS * 100_000)

/** How many Runs were going at the kill and are now interrupted. */
const newlyInterrupted = (before: Expected, after: Expected): number =>
  after?.rows.runs.filter((run) => run.state === 'interrupted' && before?.rows.runs.find(({ id }) => id === run.id)?.state === 'running').length ?? 0

const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b))
