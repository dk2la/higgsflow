import { useViewport } from '@xyflow/react'
import { Bot } from 'lucide-react'
import { useMark, type Mark } from '../watching'

/** The name of the Agent that works on a Node, above its corner. */
export function AgentMark({ nodeId }: { nodeId: string }) {
  const mark = useMark(nodeId)
  return mark && <Name mark={mark} />
}

function Name({ mark: { agent, why } }: { mark: Mark }) {
  // It can also be read when the whole Board is in view: that is when the user looks for it.
  const scale = Math.min(3, Math.max(1, 0.9 / useViewport().zoom))
  return <span className="agent-mark" data-why={why} style={{ scale: String(scale) }}><Bot /><span>{why === 'asking' ? `${agent} · asks you` : agent}</span></span>
}
