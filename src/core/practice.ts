import type { Rows } from '../shared/changes'

/**
 * Whether a Result from before Higgsfield generated is a placeholder. The user's own pictures have no Model; copies of
 * placeholders and those of the example kept theirs. The upgrade of the database goes by the same rule.
 */
export const wasPractice = ({ origin, modelName }: Pick<Rows['results'], 'origin' | 'modelName'>): boolean =>
  origin === 'generated' || modelName !== null
