import type { Rows, Table } from '../shared/changes'

/** Where each table and field is kept in the database. The window reads its rows ordered by `position`, then `id`. */
export const TABLES: { [T in Table]: { name: string; columns: Record<keyof Rows[T] & string, string> } } = {
  modelGroups: {
    name: 'model_groups',
    columns: { id: 'id', name: 'name', modelIds: 'model_ids', aspectRatio: 'aspect_ratio', position: 'position' },
  },
}
