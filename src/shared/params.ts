import { isLinkedParam } from './ports'
import type { Model, Param } from './types'

/**
 * How the parameters of a Model get their values: through a Port (ports.ts), as a setting on the Node, or not at all, because
 * the app does not support them. Whoever adds a way takes them out of the last.
 */

export const label = (name: string): string => name.replaceAll('_', ' ')

/** A single value that no Link fills. */
export const isSetting = ({ name, type }: Param): boolean => !isLinkedParam(name) && name !== 'folder_id' && !/^(array|object)/.test(type)

/** Parameters shown as settings. */
export const settingParams = (model: Model): Param[] => model.params.filter(isSetting)

/** Parameters the app cannot give a value. They stay as the Model has them, so one that requires them cannot generate. */
export const unsupportedParams = (model: Model): Param[] => model.params.filter((param) => !isLinkedParam(param.name) && !isSetting(param))

export const isEmpty = (value: unknown): boolean =>
  value === null || value === undefined || value === '' || (Array.isArray(value) && !value.length)
