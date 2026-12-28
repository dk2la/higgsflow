import type { Rows, Table } from '../shared/changes'

/**
 * Where each table and field is kept in the database. Rows are read ordered by `position`, then `id`.
 * Not here: `projects.folder`, which only `files.ts` and `deleting.ts` write. Undo puts whole rows back, and may not move a Project's files.
 * Nor are conversations, which only `conversations.ts` reads and writes, and what `knownFiles.ts` remembers: what is here gets into the
 * Activity, undo and snapshots.
 */
export const TABLES: { [T in Table]: { name: string; columns: Record<keyof Rows[T] & string, string> } } = {
  projects: { name: 'projects', columns: { id: 'id', name: 'name', budget: 'budget', position: 'position' } },
  nodes: {
    name: 'nodes',
    columns: {
      id: 'id', projectId: 'project_id', kind: 'kind', name: 'name', text: 'text', modelId: 'model_id', settings: 'settings',
      voice: 'voice', variants: 'variants', x: 'x', y: 'y', position: 'position',
    },
  },
  links: {
    name: 'links',
    columns: { id: 'id', projectId: 'project_id', from: 'from_node_id', to: 'to_node_id', port: 'port', position: 'position' },
  },
  attachedAssets: {
    name: 'attached_assets',
    columns: { id: 'id', projectId: 'project_id', nodeId: 'node_id', port: 'port', resultId: 'result_id', position: 'position' },
  },
  runs: {
    name: 'runs',
    columns: {
      id: 'id', projectId: 'project_id', nodeId: 'node_id', state: 'state', kind: 'kind', name: 'name', prompt: 'prompt',
      modelId: 'model_id', modelName: 'model_name', settings: 'settings', credits: 'credits', madeFrom: 'made_from',
      count: 'count', startedAt: 'started_at', practice: 'practice', budgetId: 'budget_id', resultId: 'result_id',
      action: 'action', position: 'position',
    },
  },
  jobs: {
    name: 'jobs',
    columns: {
      id: 'id', projectId: 'project_id', runId: 'run_id', state: 'state', sentAt: 'sent_at', higgsfieldId: 'higgsfield_id',
      reason: 'reason', position: 'position',
    },
  },
  results: {
    name: 'results',
    columns: {
      id: 'id', projectId: 'project_id', nodeId: 'node_id', runId: 'run_id', jobId: 'job_id', kind: 'kind', status: 'status', origin: 'origin',
      name: 'name', file: 'file', parts: 'parts', seed: 'seed', prompt: 'prompt', modelId: 'model_id', modelName: 'model_name',
      settings: 'settings', credits: 'credits', madeFrom: 'made_from', createdAt: 'created_at', practice: 'practice',
      cameFrom: 'came_from', position: 'position',
    },
  },
  models: {
    name: 'models',
    columns: {
      id: 'id', name: 'name', kind: 'kind', listed: 'listed', params: 'params', rules: 'rules', position: 'position',
    },
  },
  voices: {
    name: 'voices',
    columns: {
      id: 'id', name: 'name', type: 'type', example: 'example', listed: 'listed', usedAt: 'used_at', position: 'position',
    },
  },
  modelGroups: {
    name: 'model_groups',
    columns: { id: 'id', name: 'name', modelIds: 'model_ids', aspectRatio: 'aspect_ratio', position: 'position' },
  },
}

export const ALL_TABLES = Object.keys(TABLES) as Table[]
