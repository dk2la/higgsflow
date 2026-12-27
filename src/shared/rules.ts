import { Environment } from '@marcbachmann/cel-js'
import type { Model } from './types'

const environment = new Environment({ unlistedVariablesAreDyn: true })

/** CEL tells integers from decimals, and its rules expect lists where the CLI reports `null`. */
function celParams(model: Model, values: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    model.params.map((param) => {
      const value = values[param.name] ?? null
      if (value === null && param.type.startsWith('array')) return [param.name, []]
      if (Number.isInteger(value) && param.type.startsWith('integer')) return [param.name, BigInt(value as number)]
      return [param.name, value]
    }),
  )
}

/** The messages of the Model's rules that these parameter values break. */
export function brokenRules(model: Model, values: Record<string, unknown>): string[] {
  const params = celParams(model, values)
  return model.rules.flatMap((rule) => {
    try {
      return environment.parse(rule.cel)({ params }) === true ? [] : [rule.message]
    } catch {
      // A rule we cannot evaluate must not block the user: Higgsfield checks it again.
      return []
    }
  })
}
