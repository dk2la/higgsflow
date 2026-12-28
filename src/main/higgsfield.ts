import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import type { ModelSource } from '../core'
import { KINDS, type Kind, type Model, type ModelSummary, type Param, type Rule } from '../shared/types'
import type { Programs } from './programs'

/**
 * Higgsfield's own CLI, read-only. The prototype must never spend credits, so this file only
 * calls `model list` and `model get`.
 */
const run = promisify(execFile)

/** Where the CLI is. */
type Cli = Pick<Programs, 'toStart'>

/** `higgsfield` in full: the short alias `higgs` used to be this project's old CLI. */
async function higgsfield(cli: Cli, ...args: string[]): Promise<unknown> {
  const { file, env } = await cli.toStart('higgsfield')
  const { stdout } = await run(file, [...args, '--json'], {
    env,
    timeout: 30_000,
    maxBuffer: 16 * 1024 * 1024,
  })
  return JSON.parse(stdout)
}

interface CliModel {
  job_type: string
  display_name: string
  type: string
  params: Param[]
  rules?: Rule[]
}

const isMedia = (type: string): type is ModelSummary['kind'] => type !== 'text' && KINDS.includes(type as Kind)

export const higgsfieldModels = (cli: Cli): ModelSource => ({ list: () => listModels(cli), get: (id) => getModel(cli, id) })

async function listModels(cli: Cli): Promise<ModelSummary[]> {
  const models = (await higgsfield(cli, 'model', 'list')) as CliModel[]
  return models.flatMap(({ job_type: id, display_name: name, type }) => (isMedia(type) ? [{ id, name, kind: type }] : []))
}

async function getModel(cli: Cli, id: unknown): Promise<Model> {
  // The id becomes a command argument, so it must not look like a flag.
  if (typeof id !== 'string' || !/^[a-z0-9][a-z0-9_.-]*$/i.test(id)) throw new Error('Not a model id')
  const model = (await higgsfield(cli, 'model', 'get', id)) as CliModel
  if (!isMedia(model.type)) throw new Error(`${id} makes ${model.type}, which has no node`)
  return { id, name: model.display_name, kind: model.type, params: model.params, rules: model.rules ?? [] }
}
