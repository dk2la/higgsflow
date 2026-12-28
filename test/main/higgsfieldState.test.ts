import { join } from 'node:path'
import { expect, it } from 'vitest'
import { higgsfieldCli, problemOf } from '../../src/main/higgsfield'
import { findPrograms, onlyIn } from '../../src/main/programs'
import { emptyFolder } from '../core/helper'
import { standIn, type Answer } from '../standIn'
import {
  noNetwork, noNetworkElsewhere, noWorkspace, serverBroken, signedOut, signedOutElsewhere, unknownModel, versionTooOld, workspaceGone,
} from '../standIn/failures'

/** What the app knows about the state of Higgsfield, on a stand-in for the CLI in the only folder where programs are looked for. */
async function connected(...limits: number[]) {
  const cli = await standIn(await emptyFolder())
  const programs = findPrograms(join(await emptyFolder(), 'programs.json'), onlyIn(cli.folder))
  return { cli, programs, higgsfield: higgsfieldCli(programs, ...limits) }
}

const STUDIO = { id: '00000000-0000-4000-8000-0000000000a1', name: 'Studio Fox', plan: 'team', credits: 1200, chosen: true }
const UNNAMED = { id: '00000000-0000-4000-8000-0000000000a2', name: null, plan: 'free', credits: 7.5, chosen: false }

it('has no problem when the CLI is signed in and a workspace is chosen', async () => {
  const { cli, higgsfield } = await connected()
  expect(await higgsfield.state()).toEqual({ problem: null, version: '1.2.5', untested: null, workspaces: [STUDIO, UNNAMED] })
  expect((await cli.calls()).toSorted()).toEqual([['version'], ['workspace', 'list', '--json']])
})

it('says what is wrong, by the exit code where the words are the same', async () => {
  const { cli, higgsfield } = await connected()
  const workspace = { id: STUDIO.id, name: STUDIO.name, plan_type: 'team', credits: 1200, is_selected: false }
  for (const [answer, kind, words] of [
    [signedOutElsewhere, 'signed-out', 'higgsfield: request failed (no response received)'],
    [noNetworkElsewhere, 'no-connection', 'request failed (no response received)'],
    [noWorkspace, 'no-workspace', 'No workspace selected.'],
    [{ json: [workspace] }, 'no-workspace', 'No workspace selected.'],
    [serverBroken, 'other', 'Higgsfield API error (HTTP 500). request failed with status 500 Internal Server Error'],
    [{ json: { items: [] } }, 'other', 'Higgsfield’s CLI gave an answer that HiggsFlow does not understand.'],
    [versionTooOld, 'too-old', expect.stringContaining('Required: 1.4.0 or newer')],
  ] as [Answer, string, string][]) {
    await cli.answer('workspace list', answer)
    expect(await higgsfield.state()).toMatchObject({ problem: { kind, words }, version: '1.2.5' })
  }
  // The ones to choose from are there all the same.
  await cli.answer('workspace list', { json: [workspace] })
  expect((await higgsfield.state()).workspaces).toEqual([{ ...STUDIO, chosen: false }])
  // Once it is solved, nothing is left of it.
  await cli.answer('workspace list', null)
  expect(await higgsfield.state()).toMatchObject({ problem: null, workspaces: [STUDIO, UNNAMED] })
})

it('says so when Higgsfield does not answer in time', async () => {
  const { cli, higgsfield } = await connected(1000)
  await cli.answer('workspace list', { hangs: true })
  expect((await higgsfield.state()).problem).toEqual({ kind: 'other', words: 'Higgsfield’s CLI did not answer in time.' })
})

it('tells the same from any other call that failed', async () => {
  const { cli, higgsfield } = await connected()
  for (const [answer, kind] of [
    [signedOut, 'signed-out'], [noNetwork, 'no-connection'], [noWorkspace, 'no-workspace'], [workspaceGone, 'no-workspace'],
    [versionTooOld, 'too-old'], [unknownModel, 'other'],
  ] as const) {
    await cli.answer('model get', answer)
    expect(problemOf(await higgsfield.getModel('kling3_0').catch((error: unknown) => error))).toMatchObject({ kind })
  }
})

it('says when there is no CLI, or none any more where the user chose it', async () => {
  const { cli, programs, higgsfield } = await connected()
  await cli.remove()
  expect(await higgsfield.state()).toEqual({
    problem: { kind: 'no-cli', words: 'Higgsfield’s CLI was not found on this Mac.' }, version: null, untested: null, workspaces: [],
  })
  await cli.install()
  expect(await higgsfield.state()).toMatchObject({ problem: null })

  const elsewhere = await standIn(await emptyFolder())
  await programs.choose('higgsfield', join(elsewhere.folder, 'higgsfield'))
  await elsewhere.remove()
  expect(await higgsfield.state()).toMatchObject({ problem: { kind: 'cli-moved', words: expect.stringContaining(`no longer at ${elsewhere.folder}`) } })

  // Something is there, but it does not run.
  const broken = higgsfieldCli({ toStart: async () => ({ file: '/nowhere/higgsfield', env: {} }) })
  expect(await broken.state()).toMatchObject({ problem: { kind: 'no-cli', words: 'Higgsfield’s CLI could not be started.' } })
})

it('says when it was not tested with this version, and goes on', async () => {
  const { cli, higgsfield } = await connected()
  for (const [says, version, untested] of [
    ['higgsfield 1.2.4 (0000000) built 2026-01-01T00:00:00Z', '1.2.4', 'older'],
    ['higgsfield 1.2.17 (0000000) built 2026-01-01T00:00:00Z', '1.2.17', null],
    ['higgsfield 1.10.0 (0000000) built 2026-01-01T00:00:00Z', '1.10.0', 'newer'],
    ['higgsfield 9.0.0 (0000000) built 2030-01-01T00:00:00Z', '9.0.0', 'newer'],
    ['Higgsfield, the next generation', null, 'newer'],
  ] as const) {
    await cli.answer('version', { stdout: `${says}\n` })
    expect(await higgsfield.state()).toMatchObject({ problem: null, version, untested })
  }
  // Without an answer nothing is said about the version.
  await cli.answer('version', { exit: 1, stderr: 'Error: something else\n' })
  expect(await higgsfield.state()).toMatchObject({ problem: null, version: null, untested: null })
})

it('signs in through the CLI alone, and hands nothing of what it prints to anybody', async () => {
  const { cli, higgsfield } = await connected()
  await cli.answer('workspace list', signedOutElsewhere)
  await cli.answer('auth login', { stdout: 'token: made-up\n', afterwards: { 'workspace list': null } })
  expect(await higgsfield.signIn()).toBeUndefined()
  expect(await higgsfield.state()).toMatchObject({ problem: null })
  // With --json it could print what Higgsfield sent it.
  expect(await cli.calls('auth')).toEqual([['auth', 'login']])
})

it('waits for the user to sign in longer than for an answer, until it is told to stop', async () => {
  const { cli, higgsfield } = await connected(300, 60_000)
  await cli.answer('auth login', { hangs: true })
  const stop = new AbortController()
  let ended = false
  const signingIn = higgsfield.signIn(stop.signal).finally(() => { ended = true })
  signingIn.catch(() => {})
  await expect.poll(() => cli.calls('auth login')).toHaveLength(1)
  expect(await cli.running('auth login')).toBe(1)
  // By now the app gave up on an answer it asked for after that.
  await cli.answer('model get', { hangs: true })
  await expect(higgsfield.getModel('kling3_0')).rejects.toThrow('Higgsfield’s CLI did not answer in time.')
  expect(ended).toBe(false)
  stop.abort()
  await expect(signingIn).rejects.toMatchObject({ exit: null })
  // It does not go when it is asked to, so it has to be ended.
  await expect.poll(() => cli.running('auth login')).toBe(0)
  // Nor does it start when it was stopped before.
  await expect(higgsfield.signIn(stop.signal)).rejects.toThrow()
  expect(await cli.calls('auth login')).toHaveLength(1)

  const impatient = higgsfieldCli(cli, 300, 500)
  await expect(impatient.signIn()).rejects.toThrow('Higgsfield’s CLI did not answer in time.')
  await cli.answer('auth login', { exit: 3, stderr: 'Error: Authorization failed: invalid state.\n' })
  await expect(higgsfield.signIn()).rejects.toThrow('Authorization failed: invalid state.')
})

it('has the CLI remember the workspace, and only takes an id that cannot be taken for something else', async () => {
  const { cli, higgsfield } = await connected()
  const chosen = [{ id: UNNAMED.id, name: null, plan_type: 'free', credits: 7.5, is_selected: true }]
  await cli.answer('workspace set', { stdout: 'Selected workspace: made-up\n', afterwards: { 'workspace list': { json: chosen } } })
  await higgsfield.chooseWorkspace(UNNAMED.id)
  expect(await higgsfield.state()).toMatchObject({ problem: null, workspaces: [{ ...UNNAMED, chosen: true }] })
  for (const id of ['--help', '@/etc/hosts', '', 'a b', undefined]) await expect(higgsfield.chooseWorkspace(id)).rejects.toThrow('Not a workspace')
  expect(await cli.calls('workspace set')).toEqual([['workspace', 'set', UNNAMED.id]])
})
