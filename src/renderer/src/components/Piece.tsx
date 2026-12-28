import { Check, Copy } from 'lucide-react'
import { useState } from 'react'

/** Something for the user to paste elsewhere, with a button that copies it. */
export function Piece({ label, text }: { label: string; text: string }) {
  const [copied, setCopied] = useState(false)
  const copy = () => void window.higgsflow.copyText(text).then(() => setCopied(true))
  return (
    <div className="piece" role="group" aria-label={label}>
      <div className="line">
        <span className="label">{label}</span>
        <button className="secondary" onClick={copy}>{copied ? <Check /> : <Copy />}{copied ? 'Copied' : 'Copy'}</button>
      </div>
      <pre>{text}</pre>
    </div>
  )
}
