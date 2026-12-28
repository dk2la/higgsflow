import { Environment } from '@marcbachmann/cel-js'
import { EMPTY_PORTS } from './ports'
import type { Model, Rule } from './types'

const environment = new Environment({ unlistedVariablesAreDyn: true })

/** CEL tells integers from decimals and texts from objects, and its rules expect lists where the CLI reports `null`. */
function celParams(model: Model, values: Record<string, unknown>): Record<string, unknown> {
  const params = model.params.map((param) => {
    const value = values[param.name] ?? null
    if (value === null && param.type === 'array') return [param.name, []]
    // Some Models list the values of a number as text.
    const number = typeof value === 'number' || (typeof value === 'string' && /^(integer|number)/.test(param.type)) ? Number(value) : NaN
    if (!Number.isNaN(number)) return [param.name, param.type.startsWith('integer') && Number.isInteger(number) ? BigInt(number) : number]
    // One file. It is an object for Higgsfield, and only its id here.
    if (typeof value === 'string' && param.type.startsWith('object')) return [param.name, { id: value }]
    return [param.name, value]
  })
  // A rule may speak of a Port that the Model does not have.
  return { ...EMPTY_PORTS, ...Object.fromEntries(params) }
}

type Program = (context: { params: Record<string, unknown> }) => unknown
/** A Node is checked again at every change, and its rules many times to find out what would mend them. */
const programs = new Map<string, Program>()

function programOf({ cel }: Rule): Program {
  const program = programs.get(cel) ?? environment.parse(cel)
  programs.set(cel, program)
  return program
}

/** The rules of the Model that these parameter values break. */
export function brokenRules(model: Model, values: Record<string, unknown>, rules = model.rules): Rule[] {
  if (!rules.length) return []
  const params = celParams(model, values)
  return rules.filter((rule) => {
    try {
      return programOf(rule)({ params }) !== true
    } catch {
      // A rule we cannot evaluate must not block the user: Higgsfield checks it again.
      return false
    }
  })
}

/** The parameters a rule speaks of. */
export const paramsIn = ({ cel }: Rule): Set<string> => new Set([...cel.matchAll(/\bparams\.(\w+)/g)].map(([, name]) => name!))
