import { isLinkedParam } from './ports'
import type { Model, Param } from './types'

/**
 * How the parameters of a Model get their values: through a Port (ports.ts), with the voice of the Node, as a setting on it, or
 * not at all, because the app does not support them. Whoever adds a way takes them out of the last.
 */

export const label = (name: string): string => name.replaceAll('_', ' ')

/** Filled together by choosing a voice, because an id means nothing to anybody. */
const VOICE_PARAMS = ['voice_id', 'voice_type']
export const isOfVoice = (name: string): boolean => VOICE_PARAMS.includes(name)

/**
 * Whether a voice is chosen for this Model from those of the account. `dialogue` has one beside each text. A Model with a list of
 * its own has it as a setting called `voice` instead.
 */
export function takesVoice(model: Model): 'needed' | 'possible' | null {
  const param = model.params.find(({ name }) => name === 'voice_id' || name === 'dialogue')
  if (!param) return null
  return param.required ? 'needed' : 'possible'
}
export const hasOwnVoices = (model: Model): boolean => settingParams(model).some(isOwnVoice)
export const isOwnVoice = ({ name, enum: options }: Param): boolean => name === 'voice' && options !== undefined

/** How many Results one Job makes. A Node asks for each with a Job of its own, and of several from one the app would bring only the first. */
const RESULTS_OF_JOB = ['batch_size', 'num_variants']

/** A picture given by its address on the web, such as `texture_image_url`. The user's pictures have none, and nobody should have to look for one. */
const isPictureAddress = (name: string): boolean => /image.*_urls?$/.test(name)

/** Whether the name of a parameter says that the user does not choose its value on the Node. */
export const isNoSetting = (name: string): boolean =>
  isLinkedParam(name) || isOfVoice(name) || name === 'folder_id' || RESULTS_OF_JOB.includes(name) || isPictureAddress(name)

/** A single value that no Link and no voice fills, and that the user can choose. */
export const isSetting = ({ name, type }: Param): boolean => !isNoSetting(name) && !/^(array|object)/.test(type)

/** Parameters shown as settings. */
export const settingParams = (model: Model): Param[] => model.params.filter(isSetting)

/** Parameters the app cannot give a value. They stay as the Model has them, so one that requires them cannot generate. */
export const unsupportedParams = (model: Model): Param[] => model.params.filter((param) => !isLinkedParam(param.name) && !isOfVoice(param.name) && !isSetting(param))

export const isEmpty = (value: unknown): boolean =>
  value === null || value === undefined || value === '' || (Array.isArray(value) && !value.length)
