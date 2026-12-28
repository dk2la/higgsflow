import { expect, it } from 'vitest'
import { USER } from '../core/helper'
import { withCli } from './withCli'
import { jobIs, type Answer } from '../standIn'
import { noNetwork, noWorkspace, outOfRange, refusedWith, serverBroken, signedOut, unknownFile } from '../standIn/failures'

/** What Agents learn about real Credits and Runs, with everything as it is in the app but the CLI. */

const ONLY_THE_USER = 'Only the user can settle this: HiggsFlow shows them on the Node what Higgsfield has. Its result may still come then, so do not generate the same again before they have.'

interface Price { credits: number | null; reason?: string; budgetLeft?: number }

it('reads what Higgsfield asks for, and why nobody knows it, which is never taken for nothing', async () => {
  const { cli, film, agent: enterAs, core, sent } = await withCli()
  const agent = await enterAs()
  const anna = await film.add('image', 'Anna', 'red coat', 'z_image')
  await film.act('change_variants', { id: anna, variants: 3 })
  const price = () => agent.read<Price>('read_price', { nodeId: anna })
  expect(await price()).toEqual({ node: { id: anna, name: 'Anna' }, results: 3, credits: 0.45 })

  await film.act('set_budget', { id: film.id, credits: 5 })
  for (const [answer, reason] of [
    [signedOut, 'Signed out of Higgsfield.'], [noWorkspace, 'No workspace chosen.'], [outOfRange, 'duration: Input should be less than or equal to 15'],
    [serverBroken, 'Higgsfield API error (HTTP 500). request failed with status 500 Internal Server Error'],
  ] as const) {
    core.forgetPrices()
    await cli.answer('generate cost', answer)
    expect(await price()).toMatchObject({ credits: null, reason, budgetLeft: 5 })
    for (const credits of [0, 5]) {
      expect(await agent.refused('generate', { id: anna, credits })).toBe(`It is not known how many credits "Anna" takes, so nothing was sent. ${reason}`)
    }
  }
  await cli.remove()
  expect(await price()).toMatchObject({ credits: null, reason: 'Higgsfield’s CLI is missing.' })
  await cli.install()
  await cli.answer('generate cost', { json: { credits: 0 } })
  expect(await price()).toMatchObject({ credits: 0 })
  expect([await sent(), core.approvals()]).toEqual([0, []])
})

interface Run { state: string; creditsUsed?: number; results?: { id: string }[]; notArrived?: { state: string; reason: string; credits?: number }[]; waitsForUser?: string }

it('learns why a Run failed and whether that cost anything', async () => {
  const { cli, film, agent: enterAs, sent } = await withCli()
  const agent = await enterAs()
  const anna = await film.add('image', 'Anna', 'red coat', 'z_image')
  await film.act('set_budget', { id: film.id, credits: 100 })
  /** What the Agent is told of a Run after Higgsfield answered like this. */
  async function whyNot(command: string, answer: Answer) {
    await cli.answer(command, answer)
    const { result: { id } } = await agent.read<{ result: { id: string } }>('generate', { id: anna, credits: 0.15 })
    const { state, creditsUsed, notArrived, waitsForUser } = await agent.read<Run>('wait_for_run', { id })
    await cli.answer(command, null)
    const { budgetLeft } = await agent.read<Price>('read_price', { nodeId: anna })
    return [state, notArrived, creditsUsed, budgetLeft, waitsForUser] as const
  }
  const refused = (reason: string) => ['failed', [{ state: 'failed', reason, credits: 0 }], 0, 100, undefined]
  expect(await whyNot('generate create', signedOut)).toEqual(refused('Signed out of Higgsfield.'))
  expect(await whyNot('generate create', refusedWith(402, 'Payment Required'))).toEqual(refused('You do not have enough credits for it, or your plan does not include it.'))
  expect(await whyNot('generate create', outOfRange)).toEqual(refused('duration: Input should be less than or equal to 15'))

  // What Higgsfield had taken it may charge for.
  const taken = (reason: string, left: number) => ['failed', [{ state: 'failed', reason, credits: 0.15 }], 0.15, left, undefined]
  expect(await whyNot('generate get', jobIs('failed'))).toEqual(taken('Higgsfield could not make it, and does not say why.', 99.85))
  expect(await whyNot('generate get', jobIs('nsfw')))
    .toEqual(taken('Higgsfield refused the content. Change the text or the pictures: the same would be refused again.', 99.7))

  // Nothing is sent without the files it needs.
  await film.act('choose_model', { id: anna, modelId: 'gpt_image_2_5' })
  await film.picture(anna, 'me.png', 'image_references')
  await cli.answer('generate cost', { json: { credits: 0.15 } })
  const jobs = await sent()
  expect(await whyNot('upload create', { exit: 3, stderr: 'Error: Unsupported file type.\n' })).toEqual([
    'failed', [{ state: 'failed', reason: 'It was not sent and took no Credits. "me.png" could not be uploaded to Higgsfield. Unsupported file type.', credits: 0 }], 0, 99.7, undefined,
  ])
  expect(await sent()).toBe(jobs)
  expect(await whyNot('generate create', unknownFile('Image'))).toEqual([
    'failed', [{ state: 'failed', reason: 'Higgsfield did not find the files it was to be made from, although they were uploaded again.', credits: 0 }], 0, 99.7, undefined,
  ])
})

it('is told at once that only the user can say what became of a Job, and cannot do that by any tool', async () => {
  const { cli, film, agent: enterAs, core, sent } = await withCli()
  const agent = await enterAs()
  const anna = await film.add('image', 'Anna', 'red coat', 'z_image')
  await film.act('set_budget', { id: film.id, credits: 100 })
  await cli.answer('generate create', noNetwork)
  const { result: { id } } = await agent.read<{ result: { id: string } }>('generate', { id: anna, credits: 0.15 })
  const waiting = await agent.read<Run>('wait_for_run', { id })
  expect(waiting).toMatchObject({
    state: 'failed', creditsUsed: 0.15, notArrived: [{ state: 'unclear', reason: 'No connection to Higgsfield.', credits: 0.15 }],
    waitsForUser: ONLY_THE_USER,
  })
  expect(await agent.read('read_node', { id: anna })).toMatchObject({ run: id, unclear: expect.stringContaining(ONLY_THE_USER) })
  expect(await agent.read<Price>('read_price', { nodeId: anna })).toMatchObject({ budgetLeft: 99.85 })
  await cli.answer('generate create', null)
  expect(await sent()).toBe(1)

  // Nor has any tool shown it what the user has on Higgsfield.
  const [job] = (await core.snapshot()).rows.jobs
  const input = { id: job!.id, higgsfieldId: null }
  expect(await agent.refused('do_together', { actions: [{ action: 'answer_unclear_job', input }] })).toMatch(/^Only the user can do this\./)
  expect((await agent.client.listTools()).tools.map(({ name }) => name).filter((name) => /unclear|jobs?\b/.test(name))).toEqual([])
  expect((await core.snapshot()).rows.jobs).toMatchObject([{ state: 'unclear' }])
  expect(await cli.calls('generate list')).toEqual([])
})

it('lowers a Budget by whole Runs, and gives back what was never sent, also when the app was closed in between', async () => {
  const { cli, film, agent: enterAs, core, open, close, sent } = await withCli()
  const [claude, codex] = [await enterAs('Claude Code'), await enterAs('Codex')]
  await cli.answer('generate cost', { json: { credits: 1 } })
  await cli.answer('generate get', jobIs('in_progress'))
  const nodes: string[] = []
  for (const [name, variants] of [['Max', 3], ['Anna', 4], ['Tram', 2]] as const) {
    const id = await film.add('image', name, 'in the rain', 'z_image')
    await film.act('change_variants', { id, variants })
    nodes.push(id)
  }
  const [max, anna, tram] = nodes
  await film.act('set_budget', { id: film.id, credits: 20 })
  interface Begun { withinBudget?: true; budgetLeft?: number; result: { id: string } }
  expect(await claude.read<Begun>('generate', { id: max, credits: 3 })).toMatchObject({ withinBudget: true, budgetLeft: 17 })
  const ofAnna = await codex.read<Begun>('generate', { id: anna, credits: 4 })
  expect(ofAnna).toMatchObject({ withinBudget: true, budgetLeft: 13 })
  // At most four are on their way at once, so three of Anna wait for their turn.
  await expect.poll(async () => (await core.snapshot()).rows.jobs.filter(({ state }) => state === 'accepted').length).toBe(4)
  await close()

  const again = await open()
  const agent = await again.agent('Codex')
  const left = async () => (await agent.read<Price>('read_price', { nodeId: tram })).budgetLeft
  expect(await left()).toBe(16)
  const never = { state: 'failed', reason: 'It was not sent and took no Credits. HiggsFlow was closed before that.', credits: 0 }
  expect(await agent.read<Run>('wait_for_run', { id: ofAnna.result.id, seconds: 0 })).toMatchObject({ state: 'running', awaited: 1, notArrived: [never, never, never] })
  expect(await sent()).toBe(4)

  // Higgsfield had taken this one, whatever becomes of it.
  await cli.answer('generate get', jobIs('canceled'))
  expect(await agent.read<Run>('wait_for_run', { id: ofAnna.result.id })).toMatchObject({ state: 'failed', creditsUsed: 1 })
  expect(await left()).toBe(16)

  const ofTram = async (answer: Answer) => {
    await cli.answer('generate create', answer)
    const { result: { id } } = await agent.read<Begun>('generate', { id: tram, credits: 2 })
    return agent.read<Run & { id: string }>('wait_for_run', { id })
  }
  // It made neither of the two.
  expect(await ofTram(refusedWith(402, 'Payment Required'))).toMatchObject({ creditsUsed: 0 })
  expect(await left()).toBe(16)
  // Of these nobody knows, and the user finds neither.
  const { id, ...unclear } = await ofTram(noNetwork)
  expect([unclear.creditsUsed, await left()]).toEqual([2, 14])
  for (const job of (await again.core.snapshot()).rows.jobs.filter(({ state }) => state === 'unclear')) {
    expect(await again.core.run(USER, 'answer_unclear_job', { id: job.id, higgsfieldId: null })).toMatchObject({ ok: true })
  }
  const reason = 'Not recognised on Higgsfield.'
  expect(await agent.read<Run>('wait_for_run', { id })).toMatchObject({ creditsUsed: 2, notArrived: [{ state: 'unrecognised', reason, credits: 1 }, { reason }] })
  expect(await left()).toBe(14)
})

interface Asked { approval: { id: string; credits: number } }
interface Stands { id: string; state: string; askedAnew?: string; results?: { id: string }[] }

it('goes on asking when Higgsfield has a problem at the moment the user approves, until they approve once more', async () => {
  const { cli, film, agent: enterAs, core, sent } = await withCli()
  const agent = await enterAs()
  const anna = await film.add('image', 'Anna', 'red coat', 'z_image')
  const { approval } = await agent.read<Asked>('generate', { id: anna, credits: 0.15 })
  const waiting = agent.read<Stands>('wait_for_approval', { id: approval.id })
  const stillAsks = async (problem: string, name: string) => {
    expect(await core.approve(USER, approval.id)).toMatchObject({
      ok: false, problem, reason: `It is not known how many credits "Anna" takes, so nothing was sent. ${name}`, approval: { id: approval.id },
    })
    const askedAnew = `It was approved, but nothing was done: ${name}`
    expect(core.approvals()).toMatchObject([{ id: approval.id, state: 'waiting', credits: 0.15, again: askedAnew }])
    expect(await agent.read<Stands>('wait_for_approval', { id: approval.id, seconds: 0 })).toMatchObject({ id: approval.id, state: 'waiting', askedAnew, credits: 0.15 })
  }
  await cli.answer('generate cost', signedOut)
  await stillAsks('signed-out', 'Signed out of Higgsfield.')
  await cli.answer('generate cost', noWorkspace)
  await stillAsks('no-workspace', 'No workspace chosen.')
  await cli.remove()
  await stillAsks('no-cli', 'Higgsfield’s CLI is missing.')
  expect(await sent()).toBe(0)

  await cli.install()
  await cli.answer('generate cost', null)
  // Pressed twice, it is one answer.
  const answers = await Promise.all([core.approve(USER, approval.id), core.approve(USER, approval.id)])
  expect(answers.map(({ ok }) => ok)).toEqual([true, false])
  const { state, results } = await waiting
  expect(state).toBe('done')
  expect(await agent.read<Run>('wait_for_run', { id: results![0]!.id })).toMatchObject({ state: 'done', creditsUsed: 0.15 })
  expect(await sent()).toBe(1)
})

it('hears nothing about the account: neither what is left in it, nor its workspace, email or addresses', async () => {
  const { cli, film, agent: enterAs, core } = await withCli()
  const agent = await enterAs()
  const anna = await film.add('image', 'Anna', 'red coat', 'z_image')
  await film.act('change_variants', { id: anna, variants: 2 })
  const { approval } = await agent.read<Asked>('generate', { id: anna, credits: 0.3 })
  const poor = (credits: number) => ({ json: [{ id: 'a1', name: 'Studio Fox', plan_type: 'team', credits, is_selected: true, user_role: 'owner' }] })
  await cli.answer('workspace list', poor(0.21))
  const forAgents = '"Anna" takes 0.3 credits, but the user has fewer left for it. Nothing was sent.'
  expect(await agent.refused('generate', { id: anna, credits: 0.3 })).toBe(forAgents)
  // Whoever approves sees their own number.
  expect(await core.approve(USER, approval.id)).toMatchObject({ ok: false, reason: '"Anna" takes 0.3 credits, but you have only 0.21 credits left for it. Nothing was sent.' })
  expect(await agent.read<Stands>('wait_for_approval', { id: approval.id })).toMatchObject({ state: 'refused', reason: forAgents })
  expect(await agent.refused('do_together', { actions: [{ action: 'generate', input: { id: anna, credits: 0.3 } }] }))
    .toBe(forAgents)

  const words: Answer = { exit: 3, stderr: 'Error: Get "https://example.com/jobs?workspace=a1": anna@example.com may not do this\n' }
  await cli.answer('generate cost', words)
  core.forgetPrices()
  expect(await agent.read<Price>('read_price', { nodeId: anna })).toMatchObject({ credits: null, reason: 'Get "…": … may not do this' })
  await cli.answer('generate cost', null)
  await cli.answer('workspace list', null)
  await cli.answer('generate create', words)
  await film.act('set_budget', { id: film.id, credits: 5 })
  const { result: { id } } = await agent.read<{ result: { id: string } }>('generate', { id: anna, credits: 0.3 })
  expect(await agent.read<Run>('wait_for_run', { id })).toMatchObject({ notArrived: [{ state: 'unclear', reason: 'Get "…": … may not do this' }, {}] })
})

it('spends no Credits twice when two Agents ask at the same moment, and never more than the user saw', async () => {
  const { cli, film, agent: enterAs, core, sent } = await withCli()
  const agents = [await enterAs('Claude Code'), await enterAs('Codex')]
  await cli.answer('generate cost', { json: { credits: 1.5 } })
  const nodes = [await film.add('image', 'Anna', 'red coat', 'z_image'), await film.add('image', 'Max', 'beard', 'z_image')]
  for (const id of nodes) await film.act('change_variants', { id, variants: 2 })
  await film.act('set_budget', { id: film.id, credits: 5 })
  const answers = await Promise.all(agents.map((agent, at) => agent.read<{ done: boolean; budgetLeft?: number } & Partial<Asked>>('generate', { id: nodes[at], credits: 3 })))
  expect(answers.filter(({ done }) => done)).toMatchObject([{ budgetLeft: 2 }])
  const at = answers.findIndex(({ done }) => !done)
  const { approval } = answers[at]!
  expect(approval).toMatchObject({ credits: 3 })

  // Meanwhile it became dearer, and the user has approved the old number.
  await cli.answer('generate cost', { json: { credits: 2 } })
  const waiting = agents[at]!.read<Stands>('wait_for_approval', { id: approval!.id })
  expect(await core.approve(USER, approval!.id)).toMatchObject({ ok: false, approval: { credits: 4 } })
  const anew = await waiting
  expect(anew).toMatchObject({ state: 'waiting', askedAnew: 'It takes 4 credits now, not 3.', credits: 4 })
  expect(anew.id).not.toBe(approval!.id)
  await expect.poll(sent).toBe(2)

  // Less than they saw is no reason to ask.
  await cli.answer('generate cost', { json: { credits: 1 } })
  expect(await core.approve(USER, anew.id)).toEqual({ ok: true })
  const { results } = await agents[at]!.read<Stands>('wait_for_approval', { id: anew.id })
  expect(await agents[at]!.read<Run>('wait_for_run', { id: results![0]!.id })).toMatchObject({ state: 'done', creditsUsed: 2 })
  expect(await sent()).toBe(4)
  // What the user approved lowers no Budget.
  expect(await agents[0]!.read<Price>('read_price', { nodeId: nodes[0] })).toMatchObject({ budgetLeft: 2 })
})
