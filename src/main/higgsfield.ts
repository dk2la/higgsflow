import { execFile } from 'node:child_process'
import { delimiter } from 'node:path'
import { promisify } from 'node:util'
import { KINDS, type Kind, type Model, type ModelSummary, type Param, type Rule } from '../shared/types'

/**
 * Higgsfield's own CLI, read-only. The prototype must never spend credits, so this file only
 * calls `model list` and `model get`.
 */
const run = promisify(execFile)

// An app opened from Finder does not get the shell's PATH.
const PATH = [process.env.PATH, '/opt/homebrew/bin', '/usr/local/bin'].filter(Boolean).join(delimiter)

/** `higgsfield` in full: the short alias `higgs` used to be this project's old CLI. */
async function higgsfield(...args: string[]): Promise<unknown> {
  const { stdout } = await run('higgsfield', [...args, '--json'], {
    env: { ...process.env, PATH },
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

export async function listModels(): Promise<ModelSummary[]> {
  const models = (await higgsfield('model', 'list')) as CliModel[]
  return models.flatMap(({ job_type: id, display_name: name, type }) => (isMedia(type) ? [{ id, name, kind: type }] : []))
}

export async function getModel(id: unknown): Promise<Model> {
  // The id becomes a command argument, so it must not look like a flag.
  if (typeof id !== 'string' || !/^[a-z0-9][a-z0-9_.-]*$/i.test(id)) throw new Error('Not a model id')
  const model = (await higgsfield('model', 'get', id)) as CliModel
  if (!isMedia(model.type)) throw new Error(`${id} makes ${model.type}, which has no node`)
  return { id, name: model.display_name, kind: model.type, params: model.params, rules: model.rules ?? [] }
}
